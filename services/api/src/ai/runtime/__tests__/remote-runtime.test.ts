import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { OpenCodeRuntime } from "../opencode-runtime.js";
import { OpenHandsRuntime } from "../openhands-runtime.js";
import type { AgentRuntimeEvent, AgentSessionSpec } from "../agent-runtime.js";
import type { RemoteAgentScope } from "../scoped-remote-runtime.js";
import { createRemoteRuntime, remoteRuntimeAvailable } from "../remote-runtime-registry.js";

const spec: AgentSessionSpec = { projectId: "project", userId: "user", workingDirectory: "/local/project" };

test("unverified remote runtimes cannot be enabled by a flag alone", () => {
  for (const kind of ["opencode", "openhands"] as const) {
    assert.equal(remoteRuntimeAvailable(kind, true), false);
    assert.throws(() => createRemoteRuntime(kind, {} as RemoteAgentScope, true), /unavailable/);
  }
});

async function fixture(kind: "opencode" | "openhands") {
  const calls: string[] = [];
  let info: Record<string, any> = {};
  let messages: Record<string, any>[] = [];
  let pending = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    const path = url.pathname;
    calls.push(req.method + " " + path);
    if (req.headers.authorization !== "Bearer fixture") { res.writeHead(401).end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    let result: unknown;
    if (kind === "opencode") {
      if (path === "/api/session" && req.method === "POST") {
        info = { id: "ses_test", ...body, ...(body.model ? { model: { ...body.model, variant: "default" } } : {}) };
        result = { data: info };
      } else if (path === "/api/session/ses_test") result = { data: info };
      else if (path === "/api/session/ses_test/message") result = { data: messages, cursor: {} };
      else if (path === "/api/session/ses_test/permission") result = { data: pending ? [{ id: "per_test", sessionID: "ses_test", action: "edit" }] : [] };
      else if (path === "/api/session/active") result = { data: {} };
      else if (path.endsWith("/prompt")) {
        pending = true;
        messages = [
          { id: "msg_user", type: "user" },
          { id: "msg_a", type: "assistant", content: [
            { type: "text", text: "Before <think>private</think> tool" },
            { type: "tool", id: "call_a", name: "edit", state: { status: "running", input: { path: "a.ts", token: "secret" } } },
          ] },
        ];
        result = { data: { id: "msg_user" } };
      } else if (path.endsWith("/reply")) {
        pending = false;
        messages[1]!.content[1].state = { status: "completed", content: "changed" };
        messages.push({ id: "msg_b", type: "assistant", content: [{ type: "text", text: "Done" }] }, { id: "msg_idle", type: "idle", outcome: "succeeded" });
        result = {};
      } else result = {};
    } else {
      if (path === "/api/conversations" && req.method === "POST") {
        info = { id: "conv_test", ...body, execution_status: "idle", agent: { llm: { model: "test/model" } } }; result = info;
      } else if (path === "/api/conversations/conv_test") result = info;
      else if (path.endsWith("/events/search")) {
        assert.ok(Number(url.searchParams.get("limit")) <= 100);
        result = { items: messages };
      }
      else if (path.endsWith("/events") && req.method === "POST") {
        pending = true; info.execution_status = "waiting_for_confirmation";
        messages = [
          { id: "u", kind: "MessageEvent", source: "user" },
          { id: "m", kind: "MessageEvent", source: "agent", llm_message: { role: "assistant", content: [{ type: "text", text: "Before" }], reasoning_content: "private" } },
          { id: "a", kind: "ActionEvent", action: { kind: "FileEditAction", path: "a.ts", token: "secret" }, tool_call: { name: "edit", arguments: '{"path":"a.ts","token":"secret"}' } },
        ];
        result = {};
      } else if (path.endsWith("/respond_to_confirmation")) {
        assert.equal(body.accept, false);
        pending = false; info.execution_status = "idle";
        messages.push({ id: "d", kind: "ConfirmationDecisionEvent", decision: "rejected", action_ids: ["a"] },
          { id: "r", kind: "UserRejectObservation", action_id: "a", reason: "denied" });
        result = {};
      } else if (path.endsWith("/run")) {
        info.execution_status = "finished";
        messages.push({ id: "m2", kind: "MessageEvent", source: "agent", llm_message: { role: "assistant", content: [{ type: "text", text: "Finished" }] } });
        result = {};
      } else result = {};
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const scope: RemoteAgentScope = {
    projectId: "project", userId: "user", localDirectory: "/local/project", remoteDirectory: "/sandbox/project",
    baseUrl: "http://127.0.0.1:" + address.port, authHeaders: { Authorization: "Bearer fixture" },
    allowInsecureLoopback: true, ...(kind === "openhands"
      ? { agentProfile: "profile", model: "test/model", maxBudgetUsd: 1 }
      : { model: "orbin/gpt-6-luna" }),
  };
  return { scope, calls, server, pending: () => pending };
}

for (const kind of ["opencode", "openhands"] as const) {
  test(kind + " protocol scopes sessions, pauses for approval and replays actual results", async () => {
    const f = await fixture(kind);
    try {
      const runtime = kind === "opencode" ? new OpenCodeRuntime(f.scope) : new OpenHandsRuntime(f.scope);
      await assert.rejects(runtime.startSession({ ...spec, userId: "other" }), /access denied/);
      const id = await runtime.startSession(spec);
      const events: AgentRuntimeEvent[] = [];
      const paused = await runtime.sendMessage(id, "Edit the page", { onEvent: e => events.push(e) });
      assert.equal(paused.reason, "approval_required");
      assert.ok(paused.cursor);
      const approval = events.find(e => e.type === "approval_required");
      assert.ok(approval && approval.type === "approval_required");
      assert.ok(f.pending());
      assert.ok(!JSON.stringify(events).includes("private") && !JSON.stringify(events).includes("secret"));
      await runtime.decideApproval(approval.id, kind === "opencode");
      await assert.rejects(runtime.decideApproval(approval.id, true), /no longer pending/);
      // A new process resumes from the saved cursor even if the tool already
      // completed between the approval decision and reconnection.
      const resumed = kind === "opencode" ? new OpenCodeRuntime(f.scope) : new OpenHandsRuntime(f.scope);
      const after: AgentRuntimeEvent[] = [];
      assert.deepEqual(await resumed.resumeTurn(id, { resumeCursor: paused.cursor, onEvent: e => after.push(e) }), { reason: "completed" });
      assert.ok(after.some(e => e.type === "tool_result"));
      assert.ok(!after.some(e => e.type === "tool_call"));
      await assert.rejects(resumed.resumeTurn(id, { resumeCursor: "invalid" }), /checkpoint/);
      const history = await runtime.replayHistory(id);
      assert.ok(history.some(e => e.type === "tool_call"));
      assert.ok(history.some(e => e.type === "tool_result"));
      assert.ok(history.some(e => e.type === "text" && /Done|Finished/.test(e.text)));
      const other = kind === "opencode" ? new OpenCodeRuntime({ ...f.scope, userId: "other" }) : new OpenHandsRuntime({ ...f.scope, userId: "other" });
      const mutations = f.calls.filter(c => c.startsWith("POST")).length;
      await assert.rejects(other.cancel(id), /access denied/);
      assert.equal(f.calls.filter(c => c.startsWith("POST")).length, mutations);
      await runtime.closeSession(id);
    } finally { await new Promise<void>(resolve => f.server.close(() => resolve())); }
  });
}
