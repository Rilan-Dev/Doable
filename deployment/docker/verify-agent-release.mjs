// Opt-in production smoke test. Creates and removes a uniquely named test
// workspace. Run inside the Orbin API container with ORBIN_LIVE_AGENT_CHECK=1.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { sql, closeDb } from "/app/services/api/src/db/index.ts";
import { signAccessToken } from "/app/services/api/src/lib/jwt.ts";
import { getProjectPath } from "/app/services/api/src/ai/project-files.ts";

if (process.env.ORBIN_LIVE_AGENT_CHECK !== "1") throw new Error("Set ORBIN_LIVE_AGENT_CHECK=1 to run this test.");
const user = randomUUID(), workspace = randomUUID();
const email = `orbin-agent-check-${user}@example.invalid`;
const base = "http://127.0.0.1:4000";
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let project, token, created = false, completed = false;

async function request(path, method = "GET", body, timeout = 30000) {
  return fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`,
    ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(timeout) });
}

async function turn(content, approveCommand) {
  const response = await request(`/projects/${project}/chat`, "POST", { mode: "agent", model: "gpt-6-luna", content }, 720000);
  assert.ok(response.ok, `Chat returned ${response.status}`);
  const reader = response.body.getReader(), decoder = new TextDecoder(), decisions = new Set();
  let pending = "", error, tools = 0, terminal = false, approved = false, shellSucceeded = false, denied = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += decoder.decode(value, { stream: true });
    let end;
    while ((end = pending.indexOf("\n\n")) !== -1) {
      const block = pending.slice(0, end); pending = pending.slice(end + 2);
      for (const line of block.split("\n")) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") { terminal = true; continue; }
        let event;
        try { event = JSON.parse(data); } catch { continue; }
        if (event.type === "error") error = String(event.data).slice(0, 300);
        if (/tool/.test(event.type ?? "")) tools++;
        if (event.type === "tool_result" && event.data?.name === "bash" && event.data?.success === true) shellSucceeded = true;
        const approval = event.type === "approval_request" ? event.data :
          event.type === "timeline_part" && event.data?.type === "approval_request" ? event.data.data : null;
        if (approval?.id && !decisions.has(approval.id)) {
          decisions.add(approval.id);
          const path = `/projects/${project}/chat/approvals/${approval.id}`;
          const detail = await request(path);
          assert.ok(detail.ok, "Could not inspect approval");
          const record = (await detail.json()).data;
          const allowed = !!approveCommand && record.toolName === "bash" && record.details?.command?.trim() === approveCommand;
          const decision = await request(path + "/decision", "POST", { approve: allowed });
          assert.ok(decision.ok, "Could not record approval decision");
          if (allowed) approved = true;
          else if (approveCommand || ++denied > 2) throw Error("The agent repeatedly requested an unexpected action.");
        }
      }
    }
  }
  if (error) throw Error(`Agent error: ${error}`);
  assert.ok(terminal && tools > 0, "Agent did not finish a tool turn");
  if (approveCommand) assert.ok(approved, "The requested shell approval did not occur");
  if (approveCommand) assert.ok(shellSucceeded, "The approved shell command did not succeed");
  return tools;
}

try {
  await sql.begin(async q => {
    await q`INSERT INTO users(id, email, display_name, approval_status) VALUES (${user}, ${email}, 'Orbin release check', 'approved')`;
    await q`INSERT INTO workspaces(id, name, slug, owner_id, plan) VALUES (${workspace}, 'Orbin release check', ${"release-check-" + workspace}, ${user}, 'free')`;
    await q`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES (${workspace}, ${user}, 'owner')`;
  });
  created = true;
  token = await signAccessToken(user, email);
  const response = await request("/projects", "POST", { name: "Release agent check", workspaceId: workspace, frameworkId: "vite-react" });
  assert.equal(response.status, 201, "Project creation failed");
  project = (await response.json()).data.id;
  assert.match(project, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  const scaffold = await request(`/projects/${project}/scaffold`, "POST", {}, 600000);
  assert.ok(scaffold.ok && (await scaffold.json()).data.previewUrl, "Initial preview failed");
  console.log("Disposable authenticated project and initial preview ready.");
  await turn("In this disposable project, run the bash tool with exactly this command: printf orbin-approval-check. Wait for approval, then report the result. Do not run any other commands or change files.", "printf orbin-approval-check");
  console.log("Live model tool approval and continuation verified.");
  const tools = await turn("Create a minimal Help page and link Help in the existing navbar at /help. Use the existing dependencies and the registered create_file and edit_file tools. Work only in this project. The test harness will verify navigation. Do not install packages, use shell commands or access external services.");
  const history = await request(`/projects/${project}/chat/history?all=true`);
  assert.ok(history.ok);
  const messages = (await history.json()).data;
  assert.ok(messages.some(m => m.role === "assistant" && (m.timeline?.length || m.had_tool_calls)), "Saved tool history missing");
  console.log(`Live editing completed with ${tools} tool events and saved history.`);
  const require = createRequire("/app/services/api/package.json");
  const browser = await require("puppeteer").launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"] });
  try {
    const page = await browser.newPage(), home = `${base}/preview/${project}/`;
    let ready = false;
    for (let i = 0; i < 90; i++) {
      try { if ((await fetch(home, { signal: AbortSignal.timeout(5000) })).ok) { ready = true; break; } } catch {}
      await pause(2000);
    }
    assert.ok(ready, "Preview did not become ready");
    for (const [name, width, height] of [["desktop", 1280, 800], ["mobile", 390, 844]]) {
      await page.setViewport({ width, height });
      assert.ok((await page.goto(home, { waitUntil: "networkidle2", timeout: 30000 }))?.ok());
      await page.waitForFunction(() => /help/i.test(document.body.innerText) || !!document.querySelector("nav button, header button"), { timeout: 120000 });
      const find = () => [...document.querySelectorAll("nav a, header a, [role=navigation] a")].find(a =>
        /\/help\/?$/.test(new URL(a.href).pathname) && a.getBoundingClientRect().width > 0);
      let link = await page.evaluateHandle(find);
      if (!(await link.evaluate(a => !!a)) && name === "mobile") {
        const menu = await page.evaluateHandle(() => [...document.querySelectorAll("button")].find(b =>
          /menu|navigation/i.test(b.getAttribute("aria-label") || b.title || "") && b.getBoundingClientRect().width > 0));
        if (await menu.evaluate(b => !!b)) await menu.asElement().click();
        link = await page.evaluateHandle(find);
      }
      assert.ok(await link.evaluate(a => !!a), `No visible ${name} Help link`);
      await link.asElement().click();
      await page.waitForFunction(() => /\/help\/?$/.test(location.pathname) && /help/i.test(document.body.innerText), { timeout: 15000 });
      await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForFunction(() => /help/i.test(document.body.innerText), { timeout: 15000 });
      console.log(`${name} preview navigation and reload verified.`);
    }
  } finally { await browser.close(); }
  const restored = await request(`/projects/${project}/chat/history?all=true`);
  assert.ok(restored.ok);
  assert.deepEqual((await restored.json()).data.map(m => m.id), messages.map(m => m.id));
  completed = true;
  console.log("Chat history remains available after preview reload.");
} finally {
  if (project && token) {
    if (!completed) await request(`/projects/${project}/chat/abort`, "POST").catch(() => {});
    await request(`/projects/${project}`, "DELETE").catch(() => {});
    await pause(5000);
    const dir = getProjectPath(project);
    assert.equal(basename(resolve(dir)), project);
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  if (created) {
    await sql`DELETE FROM workspaces WHERE id = ${workspace} AND owner_id = ${user}`;
    await sql`DELETE FROM users WHERE id = ${user} AND email = ${email}`;
  }
  await closeDb();
  console.log("Disposable test data cleaned up.");
}
