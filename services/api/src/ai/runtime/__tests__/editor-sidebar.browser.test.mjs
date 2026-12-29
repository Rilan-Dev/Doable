import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createPortServer } from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer";

const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
const web = resolve(root, "apps/web");
const requireWeb = createRequire(resolve(web, "package.json"));
const project = "11111111-1111-4111-8111-111111111111";
const importProject = "22222222-2222-4222-8222-222222222222";
const cancelProject = "33333333-3333-4333-8333-333333333333";
const newProject = "44444444-4444-4444-8444-444444444444";
const user = { id: "test-user", email: "test@example.invalid", displayName: "Test user", avatarUrl: null };
const parts = [
  { seq: 1, at: 1, type: "text", data: "Inspecting the project." },
  { seq: 2, at: 2, type: "tool_call", data: { name: "read_file", toolCallId: "a", path: "src/app.tsx", input: { path: "src/app.tsx" } } },
  { seq: 3, at: 3, type: "tool_result", data: { name: "read_file", toolCallId: "a", success: true, output: "file contents" } },
  { seq: 4, at: 4, type: "text", data: "Checking navigation." },
  { seq: 5, at: 5, type: "tool_call", data: { name: "search", toolCallId: "b", serverName: "docs", input: { query: "navigation" } } },
  { seq: 6, at: 6, type: "tool_result", data: { name: "search", toolCallId: "b", success: false, output: "Search failed" } },
  { seq: 7, at: 7, type: "text", data: "**Navigation is ready.**" },
];

async function listen(server) {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return server.address().port;
}
async function freePort() {
  const server = createPortServer();
  const port = await listen(server);
  await new Promise(resolve => server.close(resolve));
  return port;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Run against a built web app and an isolated, synthetic API. This verifies
// the real editor sidebar, its SSE parser and history restoration in Chromium.
test("editor streams, restores, repairs imports and stops cancelled repairs", {
  skip: process.env.ORBIN_EDITOR_SMOKE !== "1" || !process.env.ORBIN_CHROMIUM,
  timeout: 180_000,
}, async () => {
  let history = [], chatRequests = 0, importScaffolds = 0, importChats = 0, cancelScaffolds = 0, cancelChats = 0, newScaffolds = 0, newChats = 0;
  const api = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "authorization,content-type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    const json = value => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
    if (path === "/auth/me") return json({ user });
    if (path === "/setup/status") return json({ setupCompleted: true });
    if (path.endsWith("/chat/history")) return json({ data: history });
    if (path.endsWith("/chat/status") || path.endsWith("/ai-status")) return json({ active: false });
    if (path === "/projects/" + importProject + "/scaffold" || path === "/projects/" + cancelProject + "/scaffold") {
      const count = path.includes(importProject) ? ++importScaffolds : ++cancelScaffolds;
      if (path.includes(importProject) && count > 3) return json({ data: { previewUrl: apiUrl + "/preview" } });
      const message = "Compilation error " + count;
      return json({ data: { previewError: { code: "PREVIEW_COMPILE_FAILED", stage: "compilation", message,
        explanation: message, file: "src/app.tsx", logs: message, resolution: "Repair source" } } });
    }
    if ((path === "/projects/" + importProject + "/chat" || path === "/projects/" + cancelProject + "/chat") && req.method === "POST") {
      const cancelled = path.includes(cancelProject);
      if (cancelled) cancelChats++; else importChats++;
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write("data: " + JSON.stringify({ type: "status", data: { message: "Repairing" } }) + "\n\n");
      if (!cancelled) { await sleep(500); res.end("data: [DONE]\n\n"); }
      return;
    }
    if (path.endsWith("/preview-url")) return json({ data: { previewUrl: apiUrl + "/preview", url: apiUrl + "/preview", running: true } });
    if (path === "/preview") {
      const fail = new URL(req.url, "http://127.0.0.1").searchParams.has("fail");
      res.writeHead(200, { "content-type": "text/html" }).end(`<h1>Preview</h1><script>${fail
        ? `parent.postMessage({type:"orbin-preview-error",errors:[{message:"ReferenceError: Menu is not defined"}]},"*")`
        : `setTimeout(()=>parent.postMessage({type:"orbin-preview-loaded"},"*"),1200)`}</script>`);
      return;
    }
    if (path === "/projects/" + newProject + "/scaffold") {
      newScaffolds++;
      if (newScaffolds === 1) return json({ data: { previewError: { code: "PREVIEW_COMPILE_FAILED", stage: "compilation", message: "SyntaxError in new app", explanation: "Compile failed", file: "src/app.tsx", logs: "SyntaxError", resolution: "Repair source" } } });
      return json({ data: { previewUrl: apiUrl + "/preview" + (newScaffolds === 2 ? "?fail=1" : "") } });
    }
    if (path === "/projects/" + newProject + "/chat" && req.method === "POST") {
      newChats++;
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.end("data: [DONE]\n\n");
      return;
    }
    if (path.endsWith("/scaffold")) return json({ data: { previewUrl: apiUrl + "/preview" } });
    if (path === "/projects/" + project + "/chat" && req.method === "POST") {
      assert.equal(req.headers.authorization, "Bearer test-token");
      chatRequests++;
      let body = "";
      for await (const chunk of req) body += chunk;
      const prompt = JSON.parse(body).content;
      history = [
        { id: "user-1", role: "user", content: prompt, created_at: new Date().toISOString() },
        { id: "assistant-1", role: "assistant", content: "Inspecting the project.Navigation is ready.", timeline: parts, created_at: new Date().toISOString() },
      ];
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      for (const part of parts) {
        res.write("data: " + JSON.stringify({ type: "timeline_part", data: part }) + "\n\n");
        await sleep(70);
      }
      res.end("data: [DONE]\n\n");
      return;
    }
    if (path.endsWith("/files")) return json({ data: [] });
    if (path === "/projects/" + project) return json({ data: { id: project, name: "Sidebar test", framework_id: "vite-react" } });
    return json({ data: {} });
  });
  const apiPort = await listen(api);
  const apiUrl = "http://127.0.0.1:" + apiPort;
  const port = await freePort();
  const webUrl = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, [requireWeb.resolve("next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: web, env: { ...process.env, API_INTERNAL_URL: apiUrl, NEXT_TELEMETRY_DISABLED: "1" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { log = (log + data).slice(-12000); });
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { await fetch(webUrl + "/login"); ready = true; break; } catch { await sleep(300); }
      if (child.exitCode !== null) break;
    }
    assert.ok(ready, "Next server did not start. " + log);
    browser = await puppeteer.launch({ executablePath: process.env.ORBIN_CHROMIUM, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    const page = await browser.newPage();
    const browserErrors = [];
    page.on("pageerror", error => browserErrors.push(String(error).slice(0, 500)));
    await page.setViewport({ width: 1280, height: 800 });
    await page.setCookie({ name: "orbin_access_token", value: "test-token", url: webUrl });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("orbin_access_token", "test-token");
      localStorage.setItem("orbin_refresh_token", "test-refresh");
    });
    // Never let a built-in API URL contact a real installation.
    await page.setRequestInterception(true);
    page.on("request", request => {
      const url = new URL(request.url());
      // The generic Docker build embeds a runtime placeholder. This test runs
      // the built web app without its web-container substitution step.
      const placeholder = "/__ORBIN_API_URL__/";
      const marker = url.pathname.indexOf(placeholder);
      if (marker >= 0) {
        const path = "/" + url.pathname.slice(marker + placeholder.length);
        return void request.continue({ url: apiUrl + path + url.search });
      }
      if (url.origin === webUrl || url.origin === apiUrl || ["data:", "blob:"].includes(url.protocol)) return void request.continue();
      if (url.pathname.startsWith("/projects/") || url.pathname.startsWith("/auth/") || url.pathname.startsWith("/workspaces") || url.pathname.startsWith("/ai-")) {
        return void request.continue({ url: apiUrl + url.pathname + url.search });
      }
      return void request.abort();
    });
    await page.goto(webUrl + "/editor/" + project, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForSelector('textarea[placeholder="Ask Orbin..."]', { timeout: 60_000 }).catch(async error => {
      const body = await page.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => "");
      throw new Error(`${error.message}; page=${page.url()}; body=${body}; errors=${browserErrors.slice(-3).join(" | ")}`);
    });
    await page.type('textarea[placeholder="Ask Orbin..."]', "Inspect navigation");
    await page.keyboard.press("Enter");
    const checkRows = () => {
      const rows = [...document.querySelectorAll("[data-agent-part]")];
      return rows.length === 5 && rows.map(el => el.getAttribute("data-agent-part")).join(",") ===
        "text,tool_call,text,tool_call,text" &&
        ["Inspecting the project", "Read file", "Checking navigation", "search", "Navigation is ready"]
          .every((value, index) => rows[index].textContent.includes(value));
    };
    await page.waitForFunction(checkRows, { timeout: 30_000 });
    assert.equal(await page.$eval('[data-agent-part="text"]:last-child strong', el => el.textContent), "Navigation is ready.");
    assert.equal(chatRequests, 1);
    const evidence = process.env.ORBIN_EVIDENCE_DIR;
    if (evidence) {
      await mkdir(evidence, { recursive: true });
      await page.screenshot({ path: resolve(evidence, "agent-sidebar-desktop.png") });
    }
    await page.evaluate(() => {
      const summary = document.querySelector('details[data-agent-part="tool_call"] > summary');
      if (!summary) throw new Error("Tool input disclosure is missing");
      summary.focus();
    });
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some(el => el.textContent === "Resume following"), { timeout: 5000 });
    // Following can resume automatically while Chromium scrolls the focused
    // disclosure into view. The button may disappear between these calls.
    await page.evaluate(() => [...document.querySelectorAll("button")].find(el => el.textContent === "Resume following")?.click());
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(checkRows, { timeout: 30_000 });
    await page.setViewport({ width: 390, height: 844 });
    await page.waitForFunction(checkRows, { timeout: 10_000 });
    await page.waitForFunction(() => {
      const input = document.querySelector('textarea[placeholder="Ask Orbin..."]');
      return input && input.getBoundingClientRect().width > 300 && input.getBoundingClientRect().height > 0;
    }, { timeout: 10_000 });
    if (evidence) await page.screenshot({ path: resolve(evidence, "agent-sidebar-mobile.png") });
    await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="Editor panels"] button')]
      .some(el => el.textContent.trim() === "preview"), { timeout: 10000 });
    await page.evaluate(() => [...document.querySelectorAll('[aria-label="Editor panels"] button')]
      .find(el => el.textContent.trim() === "preview")?.click());
    await page.waitForFunction(() => {
      const preview = document.querySelector('iframe[title="App Preview"]');
      const input = document.querySelector('textarea[placeholder="Ask Orbin..."]');
      return preview && preview.getBoundingClientRect().width > 300 && input.getBoundingClientRect().width === 0;
    }, { timeout: 10_000 });
    if (evidence) await page.screenshot({ path: resolve(evidence, "agent-preview-mobile.png") });
    await page.evaluate(() => [...document.querySelectorAll('[aria-label="Editor panels"] button')]
      .find(el => el.textContent.trim() === "chat")?.click());
    await page.waitForFunction(checkRows, { timeout: 10_000 });
    assert.equal(chatRequests, 1, "refresh must not execute another turn");
    await page.setViewport({ width: 1280, height: 800 });
    await page.evaluate(id => sessionStorage.setItem("orbin_import_preview_" + id, JSON.stringify({ attempts: 0, signatures: [] })), importProject);
    await page.goto(webUrl + "/editor/" + importProject, { waitUntil: "domcontentloaded" });
    // The status subtitle can change as soon as the streamed turn starts.
    // Assert the repair request and final loaded preview instead of that transient label.
    for (let i = 0; i < 300 && !importChats; i++) await sleep(100);
    assert.ok(importChats > 0, "The first preview repair must start");
    await page.waitForSelector('iframe[title="App Preview"][src*="/preview"]', { timeout: 60_000 });
    await page.waitForFunction(id => sessionStorage.getItem("orbin_import_preview_" + id) === null, {}, importProject);
    assert.equal(importChats, 3, "distinct failures should be repaired in order");
    assert.equal(importScaffolds, 4);
    assert.equal(await page.evaluate(id => sessionStorage.getItem("orbin_import_preview_" + id), importProject), null);
    await page.evaluate(id => sessionStorage.setItem("orbin_import_preview_" + id, JSON.stringify({ attempts: 0, signatures: [] })), cancelProject);
    await page.goto(webUrl + "/editor/" + cancelProject, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[title="Stop generation"]', { timeout: 30_000 });
    for (let i = 0; i < 100 && !cancelChats; i++) await sleep(100);
    assert.equal(cancelChats, 1, "the repair request must start before cancellation");
    await page.click('button[title="Stop generation"]');
    await page.waitForFunction(() => document.body.textContent.includes("Automatic preview repair stopped"), { timeout: 10_000 });
    await sleep(1000);
    assert.equal(cancelChats, 1);
    assert.equal(cancelScaffolds, 1, "cancelled repair must not restart preview");
    assert.equal(await page.evaluate(id => sessionStorage.getItem("orbin_import_preview_" + id), cancelProject), null);
    await page.evaluate(id => sessionStorage.setItem("orbin_import_preview_" + id, JSON.stringify({ attempts: 0, signatures: [] })), newProject);
    await page.goto(webUrl + "/editor/" + newProject, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.textContent.includes("Loading your preview"), { timeout: 60_000 });
    await page.waitForFunction(id => sessionStorage.getItem("orbin_import_preview_" + id) === null, { timeout: 60_000 }, newProject);
    assert.equal(newChats, 2, "new projects should repair compilation and application errors");
    assert.equal(newScaffolds, 3);
    assert.equal(await page.$('[role="status"] .animate-spin'), null, "loading ends only after the preview loads");
  } finally {
    if (browser) await browser.close();
    if (child.pid && child.exitCode === null) {
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      else child.kill("SIGTERM");
    }
    api.closeAllConnections();
    await new Promise(resolve => api.close(resolve));
  }
});
