// Opt-in authenticated, read-only public MCP call through the real agent.
// All Orbin records belong to a uniquely named disposable workspace.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { sql, closeDb } from "/app/services/api/src/db/index.ts";
import { signAccessToken } from "/app/services/api/src/lib/jwt.ts";
import { getProjectPath } from "/app/services/api/src/ai/project-files.ts";

if (process.env.ORBIN_LIVE_MCP_CHECK !== "1") throw Error("Set ORBIN_LIVE_MCP_CHECK=1 to run.");
const user = randomUUID(), workspace = randomUUID(), email = `orbin-mcp-check-${user}@example.invalid`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let token, project, connector, created = false, finished = false;
async function request(path, method = "GET", body, timeout = 30000) {
  return fetch("http://127.0.0.1:4000" + path, { method, headers: {
    Authorization: "Bearer " + token, ...(body === undefined ? {} : { "Content-Type": "application/json" }),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(timeout) });
}
try {
  await sql.begin(async q => {
    await q`INSERT INTO users(id,email,display_name,approval_status) VALUES (${user},${email},'MCP check','approved')`;
    await q`INSERT INTO workspaces(id,name,slug,owner_id,plan) VALUES (${workspace},'MCP check',${"mcp-check-" + workspace},${user},'free')`;
    await q`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES (${workspace},${user},'owner')`;
  });
  created = true;
  token = await signAccessToken(user, email);
  const p = await request("/projects", "POST", { name: "MCP check", workspaceId: workspace, frameworkId: "vite-react" });
  assert.equal(p.status, 201);
  project = (await p.json()).data.id;
  assert.match(project, /^[0-9a-f-]{36}$/i);
  const scaffold = await request(`/projects/${project}/scaffold`, "POST", {}, 600000);
  assert.ok(scaffold.ok);
  const c = await request(`/workspaces/${workspace}/connectors`, "POST", {
    scope: "project", projectId: project, name: "DeepWiki smoke", transportType: "streamable_http",
    serverUrl: "https://mcp.deepwiki.com/mcp", authType: "none",
  });
  assert.equal(c.status, 201);
  connector = (await c.json()).data.id;
  assert.match(connector, /^[0-9a-f-]{36}$/i);
  const tested = await request(`/workspaces/${workspace}/connectors/${connector}/test`, "POST", {}, 120000);
  assert.ok(tested.ok && (await tested.json()).data.success, "MCP discovery failed");
  const response = await request(`/projects/${project}/chat`, "POST", {
    mode: "agent", model: "gpt-6-luna",
    content: "Use the DeepWiki smoke MCP read_wiki_structure tool for the public repository modelcontextprotocol/typescript-sdk. Summarize one topic from its result. Do not change files or run shell commands.",
  }, 720000);
  assert.ok(response.ok);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = "", error, done = false;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    pending += decoder.decode(chunk.value, { stream: true });
    let end;
    while ((end = pending.indexOf("\n\n")) !== -1) {
      const block = pending.slice(0, end); pending = pending.slice(end + 2);
      for (const line of block.split("\n")) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") { done = true; continue; }
        let event;
        try { event = JSON.parse(data); } catch { continue; }
        if (event.type === "error") error = true;
        const approval = event.type === "approval_request" ? event.data :
          event.type === "timeline_part" && event.data?.type === "approval_request" ? event.data.data : null;
        if (approval?.id) {
          const path = `/projects/${project}/chat/approvals/${approval.id}`;
          const detail = await request(path);
          assert.ok(detail.ok);
          const record = (await detail.json()).data;
          const allow = /deepwiki.*read_wiki_structure/i.test(record.toolName ?? "");
          assert.ok((await request(path + "/decision", "POST", { approve: allow })).ok);
          if (!allow) throw Error("Unexpected approval denied");
        }
      }
    }
  }
  assert.ok(done && !error, "Agent turn failed");
  const h = await request(`/projects/${project}/chat/history?all=true`);
  assert.ok(h.ok);
  const timeline = (await h.json()).data.filter(m => m.role === "assistant").at(-1)?.timeline ?? [];
  const call = timeline.findIndex(p => p.type === "tool_call" && /deepwiki.*read_wiki_structure/i.test(p.data?.name ?? ""));
  const result = timeline.findIndex(p => p.type === "tool_result" && p.data?.toolCallId === timeline[call]?.data?.toolCallId);
  const text = timeline.findIndex((p, i) => i > result && p.type === "text" && String(p.data).trim());
  assert.ok(call >= 0 && result > call && text > result, "Missing ordered MCP call, result or continuation");
  assert.notEqual(timeline[result].data.success, false);
  finished = true;
  console.log("Authenticated MCP discovery, read-only invocation, model continuation and saved timeline verified.");
} finally {
  if (project && token) {
    if (!finished) await request(`/projects/${project}/chat/abort`, "POST").catch(() => {});
    await request(`/projects/${project}`, "DELETE").catch(() => {});
  }
  if (connector && token) await request(`/workspaces/${workspace}/connectors/${connector}`, "DELETE").catch(() => {});
  if (project && /^[0-9a-f-]{36}$/i.test(project)) {
    await pause(5000);
    const dir = getProjectPath(project);
    assert.equal(basename(resolve(dir)), project);
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  if (created) {
    await sql`DELETE FROM workspaces WHERE id=${workspace} AND owner_id=${user}`;
    await sql`DELETE FROM users WHERE id=${user} AND email=${email}`;
  }
  await closeDb();
  console.log("Disposable MCP check data cleaned up.");
}
