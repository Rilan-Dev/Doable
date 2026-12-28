// Private, bounded Responses relay for an isolated Orbin preview. The upstream
// credential never enters the preview API, its database, or the browser.
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const upstream = JSON.parse(readFileSync("/run/secrets/upstream.json", "utf8"));
const secret = readFileSync("/run/secrets/relay-token", "utf8").trim();
const target = new URL(upstream.baseUrl.replace(/\/$/, "") + "/responses");
if (target.protocol !== "https:" || target.username || target.password || !upstream.token || secret.length < 32) {
  throw Error("Invalid preview relay configuration");
}
const stateFile = "/data/budget.json";
let state = { day: "", units: 0, requests: 0 };
try { state = JSON.parse(readFileSync(stateFile, "utf8")); } catch (error) {
  if (error.code !== "ENOENT") throw error;
}
function authorized(header) {
  const actual = Buffer.from(header ?? ""), expected = Buffer.from("Bearer " + secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
function reply(res, status, message) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify({ error: { message, type: "preview_relay_error" } }));
}
function reserve(units) {
  const day = new Date().toISOString().slice(0, 10);
  if (state.day !== day) state = { day, units: 0, requests: 0 };
  if (state.requests >= 200 || state.units + units > 2000000) return false;
  state.units += units;
  state.requests++;
  writeFileSync(stateFile + ".tmp", JSON.stringify(state), { mode: 0o600 });
  renameSync(stateFile + ".tmp", stateFile);
  return true;
}
function hasUnsupportedInput(value) {
  if (!value || typeof value !== "object") return false;
  if (["input_image", "input_file", "input_audio", "computer_use_preview"].includes(value.type)) return true;
  return Object.values(value).some(hasUnsupportedInput);
}
createServer(async (req, res) => {
  if (!authorized(req.headers.authorization)) return reply(res, 401, "Unauthorized");
  if (req.method !== "POST" || req.url !== "/v1/responses") return reply(res, 404, "Not found");
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1024 * 1024) return reply(res, 413, "Request too large");
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body.model !== "gpt-6-luna" || hasUnsupportedInput(body.input) ||
        (body.tools && (!Array.isArray(body.tools) || body.tools.some(t => t.type !== "function")))) {
      return reply(res, 400, "Only text requests and function tools are supported");
    }
    const requested = Number(body.max_output_tokens ?? 8192);
    if (!Number.isSafeInteger(requested) || requested < 1) return reply(res, 400, "Invalid output limit");
    body.max_output_tokens = Math.min(requested, 8192);
    // Byte length conservatively reserves input capacity before forwarding.
    if (!reserve(size + body.max_output_tokens)) return reply(res, 429, "Daily preview budget exhausted");
    const response = await fetch(target, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(600000),
      headers: { authorization: "Bearer " + upstream.token, "content-type": "application/json",
        accept: body.stream ? "text/event-stream" : "application/json" },
      body: JSON.stringify(body),
    });
    res.writeHead(response.status, {
      "content-type": response.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    });
    if (response.body) await pipeline(Readable.fromWeb(response.body), res);
    else res.end();
  } catch {
    if (res.headersSent) res.destroy();
    else reply(res, 502, "Preview provider unavailable");
  }
}).listen(8080, "0.0.0.0");
