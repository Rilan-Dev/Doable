/**
 * OpenAI-compatibility stream normalizer.
 *
 * Some OpenAI-compatible gateways emit an SSE "keepalive" chunk while they
 * wait on the upstream model's first byte — a syntactically valid
 * chat.completion.chunk carrying an empty delta, a null finish_reason, and
 * crucially an `id`/`model` of its own (OmniRoute uses
 * `chatcmpl-keepalive` / `keepalive`, fired after 2s). They do this because
 * a bare SSE comment (`: keepalive`) is dropped by naive line-based clients
 * and some HTTP clients time out waiting for first byte.
 *
 * The OpenAI streaming contract says every chunk of one completion shares a
 * single `id`. The Copilot CLI honours that: it groups chunks by id, so a
 * keepalive reads as a SECOND completion which never receives a
 * finish_reason. The CLI then fails the stream with
 *
 *     StreamingErrorRetryProcessor: Non-API error detected:
 *     missing finish_reason for choice 0
 *
 * retries ~6 times, aborts each stream, and surfaces "Unknown error" — the
 * turn produces no content and no tool calls. It only bites on slow
 * requests (large tool sets / long prompts) because the keepalive is only
 * emitted once the wait exceeds the gateway's threshold, which is why small
 * test requests against the same gateway look perfectly healthy.
 *
 * This proxy forwards requests untouched and filters those information-free
 * chunks out of the response stream. Unlike gemini-proxy.ts it rewrites
 * nothing in the request — the gateways this serves accept the SDK's
 * parameters fine; the problem is purely the response shape.
 */

import { Hono } from "hono";
import { createHmac, timingSafeEqual } from "node:crypto";
import { INTERNAL_SECRET } from "../lib/secrets.js";
import { normalizeCompatStream } from "../lib/compat-stream.js";

export const compatProxyRoutes = new Hono({ strict: false });

/**
 * The upstream is carried in the path, so it MUST NOT be attacker-choosable:
 * this route forwards the caller's Authorization header, and the api process
 * can reach the docker network, the host, and any cloud metadata endpoint.
 * An unsigned token would make this a straightforward SSRF plus a credential
 * exfiltration primitive — and it is reachable from the internet, because
 * Caddy maps /api/* onto this server.
 *
 * The token is therefore HMAC-signed with INTERNAL_SECRET. Only this process
 * can mint one, so the destination is always a provider the server itself
 * resolved; a forged or edited token is rejected before any fetch happens.
 */
function sign(value: string): string {
  return createHmac("sha256", INTERNAL_SECRET).update(value).digest("base64url");
}

export function encodeUpstream(baseUrl: string): string {
  const payload = Buffer.from(baseUrl, "utf8").toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function decodeUpstream(token: string): string | null {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const provided = token.slice(dot + 1);
  const expected = sign(payload);
  // Constant-time compare; Buffer lengths must match first.
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const url = Buffer.from(payload, "base64url").toString("utf8");
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return url.replace(/\/$/, "");
  } catch {
    return null;
  }
}

/**
 * Only the Copilot CLI running inside this container is a legitimate caller,
 * and it dials 127.0.0.1 directly. Anything arriving through Caddy carries a
 * docker-network source address, so a loopback check cheaply excludes the
 * whole internet even if a signed token ever leaked.
 */
function isLoopbackCaller(c: { env?: unknown }): boolean {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  const addr = env?.incoming?.socket?.remoteAddress;
  if (!addr) return false; // unknown origin -> refuse
  return addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
}

compatProxyRoutes.all("/:upstream/*", async (c) => {
  if (!isLoopbackCaller(c)) {
    return c.json({ error: { message: "Not found", type: "proxy_error" } }, 404);
  }
  const token = c.req.param("upstream");
  const upstream = decodeUpstream(token);
  if (!upstream) return c.json({ error: { message: "Invalid upstream", type: "proxy_error" } }, 400);

  const subPath = c.req.path.replace(new RegExp(`^/__compat-proxy/${token}`), "");
  const search = new URL(c.req.url).search;
  const targetUrl = `${upstream}${subPath}${search}`;

  const headers: Record<string, string> = {};
  for (const h of ["authorization", "content-type", "x-api-key", "api-key", "accept"]) {
    const v = c.req.header(h);
    if (v) headers[h] = v;
  }

  const method = c.req.method;
  // manual: a redirect would be followed with the Authorization header
  // attached, to a host the signature never covered.
  const init: RequestInit = { method, headers, redirect: "manual" };
  if (method !== "GET" && method !== "HEAD") {
    init.body = await c.req.text();
  }

  let resp: Response;
  try {
    resp = await fetch(targetUrl, init);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[CompatProxy] upstream fetch failed:", msg);
    return c.json({ error: { message: `Proxy error: ${msg}`, type: "proxy_error" } }, 502);
  }

  const contentType = resp.headers.get("content-type") ?? "application/json";
  const isSse = contentType.includes("text/event-stream");

  if (!isSse || !resp.body) {
    const text = await resp.text();
    return new Response(text, { status: resp.status, headers: { "content-type": contentType } });
  }

  // Responses events use named SSE frames. Preserve their bytes and framing
  // exactly. The keepalive workaround applies only to chat completion chunks.
  const stream = normalizeCompatStream(resp.body, subPath);
  return new Response(stream, {
    status: resp.status,
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
});
