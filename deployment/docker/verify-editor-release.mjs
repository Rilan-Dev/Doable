// Authenticated Chromium check using a disposable workspace. Run inside orbin-api.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { sql, closeDb } from "/app/services/api/src/db/index.ts";
import { signAccessToken } from "/app/services/api/src/lib/jwt.ts";
import { getProjectPath } from "/app/services/api/src/ai/project-files.ts";

if (process.env.ORBIN_LIVE_BROWSER_CHECK !== "1") throw Error("Live browser check is opt-in");
const require = createRequire("/app/services/api/package.json");
const puppeteer = require("puppeteer");
const user = randomUUID(), workspace = randomUUID();
const email = `orbin-browser-check-${user}@example.invalid`;
const origin = process.env.ORBIN_PUBLIC_URL || "https://orbin.ostechnologies.in";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let token, project, created = false, browser;
async function request(path, method = "GET", body, timeout = 30000) {
  return fetch("http://127.0.0.1:4000" + path, {
    method, headers: { Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(timeout),
  });
}
try {
  await sql.begin(async q => {
    await q`INSERT INTO users(id,email,display_name,approval_status) VALUES (${user},${email},'Browser check','approved')`;
    await q`INSERT INTO workspaces(id,name,slug,owner_id,plan) VALUES (${workspace},'Browser check',${"browser-check-" + workspace},${user},'free')`;
    await q`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES (${workspace},${user},'owner')`;
  });
  created = true;
  token = await signAccessToken(user, email);
  const response = await request("/projects", "POST", { name: "Browser check", workspaceId: workspace, frameworkId: "vite-react" });
  assert.equal(response.status, 201);
  project = (await response.json()).data.id;
  assert.match(project, /^[0-9a-f-]{36}$/i);
  const scaffold = await request(`/projects/${project}/scaffold`, "POST", {}, 600000);
  assert.ok(scaffold.ok && (await scaffold.json()).data.previewUrl);
  console.log("Disposable browser workspace and preview ready.");
  browser = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.setCookie({ name: "orbin_access_token", value: token, url: origin, secure: true });
  await page.evaluateOnNewDocument((access, site) => {
    if (location.origin !== site) return;
    localStorage.setItem("orbin_access_token", access);
    localStorage.setItem("orbin_refresh_token", "disposable-browser-check");
  }, token, origin);
  await page.setRequestInterception(true);
  page.on("request", req => {
    const u = new URL(req.url());
    if (u.origin === origin || u.origin === origin.replace(/^http/, "ws") || ["data:", "blob:"].includes(u.protocol)) return void req.continue();
    void req.abort();
  });
  let finished = false, chatRequests = 0, requestedEffort;
  const chatUrl = `/projects/${project}/chat`;
  page.on("request", req => {
    if (req.method() === "POST" && new URL(req.url()).pathname.endsWith(chatUrl)) {
      chatRequests++;
      try { requestedEffort = JSON.parse(req.postData()).reasoningEffort; } catch {}
    }
  });
  page.on("requestfinished", req => { if (req.method() === "POST" && new URL(req.url()).pathname.endsWith(chatUrl)) finished = true; });
  const loaded = await page.goto(origin + "/editor/" + project, { waitUntil: "domcontentloaded", timeout: 90000 });
  assert.ok(loaded?.ok(), "Editor page failed to load");
  const composer = 'textarea[placeholder="Ask Orbin..."]';
  await page.waitForSelector(composer, { timeout: 90000 });
  const effort = 'select[aria-label="Reasoning effort"]';
  await page.waitForSelector(effort, { timeout: 30000 });
  await page.select(effort, "high");
  await page.type(composer, "Read the main application entry file and tell me its title. Do not change files.");
  await page.keyboard.press("Enter");
  for (let i = 0; i < 180 && !finished; i++) await sleep(2000);
  assert.ok(finished, "Browser chat did not complete");
  assert.equal(chatRequests, 1, "Chat submitted more than once");
  assert.equal(requestedEffort, "high", "Selected reasoning effort was not sent");
  const history = await request(`/projects/${project}/chat/history?all=true`);
  assert.ok(history.ok);
  const messages = (await history.json()).data;
  const assistant = messages.filter(m => m.role === "assistant").at(-1);
  assert.ok(assistant?.timeline?.length, "No durable assistant timeline");
  const parts = assistant.timeline;
  const call = parts.findIndex(p => p.type === "tool_call");
  const result = parts.findIndex(p => p.type === "tool_result" && p.data?.toolCallId === parts[call]?.data?.toolCallId);
  const final = parts.findIndex((p, i) => i > result && p.type === "text" && String(p.data).trim());
  assert.ok(call >= 0 && result > call && final > result, "Expected ordered tool result and following text");
  await page.waitForFunction(() => !!document.querySelector("summary"), { timeout: 30000 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(composer, { timeout: 90000 });
  await page.waitForSelector(effort, { timeout: 30000 });
  assert.equal(await page.$eval(effort, el => el.value), "high", "Reasoning effort was not restored");
  await page.waitForFunction(() => !!document.querySelector("summary"), { timeout: 30000 });
  await page.setViewport({ width: 390, height: 844 });
  await page.waitForFunction(() => {
    const input = document.querySelector('textarea[placeholder="Ask Orbin..."]');
    return input && input.getBoundingClientRect().width > 300;
  }, { timeout: 30000 });
  assert.equal(chatRequests, 1, "Reload must not submit a new turn");
  console.log("Authenticated Chromium chat, ordered tool results and final text, history reload, and mobile sidebar verified.");
} finally {
  if (browser) await browser.close().catch(() => {});
  if (project && token) {
    await request(`/projects/${project}/chat/abort`, "POST").catch(() => {});
    await request(`/projects/${project}`, "DELETE").catch(() => {});
    await sleep(5000);
    const dir = getProjectPath(project);
    assert.equal(basename(resolve(dir)), project);
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  if (created) {
    await sql`DELETE FROM workspaces WHERE id=${workspace} AND owner_id=${user}`;
    await sql`DELETE FROM users WHERE id=${user} AND email=${email}`;
  }
  await closeDb();
  console.log("Disposable browser check data cleaned up.");
}
