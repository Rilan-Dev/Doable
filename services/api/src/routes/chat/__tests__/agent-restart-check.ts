import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import type { Tool, ToolInvocation } from "@github/copilot-sdk";
import type { AgentApproval } from "@orbin/shared/types/agent-timeline";

// This check is run only against the disposable database created by CI.
assert.equal(process.env.ORBIN_AGENT_RESTART_TEST, "1");
const phase = process.argv[2];
assert.ok(phase === "create" || phase === "resume");
assert.ok(process.env.DATABASE_URL);
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "postgres");
url.pathname = "/orbin_agent_test_restart";
process.env.DATABASE_URL = url.toString();
const { sql, closeDb } = await import("../../../db/index.js");
const [database] = await sql`SELECT current_database() AS name`;
assert.equal(database?.name, "orbin_agent_test_restart");

const project = "10000000-0000-4000-8000-000000000001";
const user = "10000000-0000-4000-8000-000000000002";
const session = "10000000-0000-4000-8000-000000000003";
const message = "10000000-0000-4000-8000-000000000004";
const sdkSession = "10000000-0000-4000-8000-000000000005";
const approvals = await import("../agent-approvals.js");

if (phase === "create") {
  await sql.unsafe(`
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    CREATE FUNCTION doable_current_user_id() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
    CREATE TABLE users (id uuid PRIMARY KEY);
    CREATE TABLE projects (id uuid PRIMARY KEY);
    CREATE TABLE ai_sessions (id uuid PRIMARY KEY, project_id text NOT NULL, user_id text NOT NULL, copilot_session_id text);
    CREATE TABLE ai_messages (id uuid PRIMARY KEY, session_id uuid REFERENCES ai_sessions(id), role text NOT NULL,
      content text, encrypted_content text, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE test_effects (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
  `);
  for (const file of ["103_agent_continuation.sql", "104_agent_approvals.sql"]) {
    await sql.unsafe(await readFile(new URL(`../../../db/migrations/${file}`, import.meta.url), "utf8"));
  }
  await sql`INSERT INTO users (id) VALUES (${user})`;
  await sql`INSERT INTO projects (id) VALUES (${project})`;
  await sql`INSERT INTO ai_sessions (id, project_id, user_id, copilot_session_id)
    VALUES (${session}, ${project}, ${user}, ${sdkSession})`;
  await sql`INSERT INTO ai_messages (id, session_id, role, content, created_at)
    VALUES (${randomUUID()}, ${session}, 'user', 'Test the approval', now() - interval '1 minute')`;
  await sql`INSERT INTO ai_messages (id, session_id, role, content, agent_status)
    VALUES (${message}, ${session}, 'assistant', '', 'running')`;
  const tool: Tool = { name: "run_supabase_migration", handler: async () => { throw new Error("Unexpected execution"); } };
  const wrapped = approvals.withAgentApprovals([tool], project, user)[0]!;
  const received: AgentApproval[] = [];
  const ready = new Promise<void>(resolve => approvals.registerApprovalEmitter(project, user, item => {
    received.push(item);
    if (received.length === 2) resolve();
  }));
  for (const call of ["approve-call", "deny-call"]) {
    const invocation: ToolInvocation = { sessionId: sdkSession, toolCallId: call, toolName: tool.name, arguments: {} };
    void Promise.resolve(wrapped.handler({}, invocation)).catch(() => {});
  }
  await ready;
  console.log("Two approvals persisted before process interruption");
  // Leave both handlers waiting, as they would be during a process crash.
  process.exit(0);
}

try {
  const rows = await sql<Array<{ id: string; tool_call_id: string; status: string }>>`
    SELECT id, tool_call_id, status FROM ai_agent_approvals WHERE project_id = ${project}`;
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.status === "pending"));
  const approve = rows.find(row => row.tool_call_id === "approve-call")!;
  const deny = rows.find(row => row.tool_call_id === "deny-call")!;
  assert.equal(await approvals.getApproval(approve.id, project, randomUUID()), null);
  const fakeTool: Tool = { name: "run_supabase_migration", handler: async () => {
    await sql`INSERT INTO test_effects DEFAULT VALUES`;
    return { success: true, message: "Applied once" };
  } };
  const execute = (id: string, p: string, u: string) => approvals.executeApproval(id, p, u, async () => fakeTool);
  await Promise.all([
    approvals.decideApproval(approve.id, project, user, true, execute),
    approvals.decideApproval(approve.id, project, user, true, execute),
    approvals.decideApproval(deny.id, project, user, false, execute),
  ]);
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const a = await approvals.getApproval(approve.id, project, user);
    const d = await approvals.getApproval(deny.id, project, user);
    if (a?.status === "completed" && a.needsContinuation && d?.needsContinuation) break;
    await delay(500);
  }
  assert.equal((await approvals.getApproval(approve.id, project, user))?.status, "completed");
  assert.equal((await approvals.getApproval(deny.id, project, user))?.status, "denied");
  await execute(approve.id, project, user);
  const [effects] = await sql`SELECT count(*)::int AS count FROM test_effects`;
  assert.equal(effects?.count, 1);
  for (const row of [approve, deny]) {
    assert.ok(await approvals.claimApprovalContinuation(row.id, project, user));
    assert.equal(await approvals.claimApprovalContinuation(row.id, project, user), null);
  }
  console.log("Approval restart, authorization, single execution and continuation passed");
} finally {
  await closeDb();
}
