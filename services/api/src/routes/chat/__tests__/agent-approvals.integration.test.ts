import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Tool, ToolInvocation } from "@github/copilot-sdk";
import type { AgentApproval } from "@orbin/shared/types/agent-timeline";

const testUrl = process.env.ORBIN_AGENT_TEST_DATABASE_URL;

test("durable approvals and timeline survive retries and interrupted execution", { skip: !testUrl }, async () => {
  process.env.DATABASE_URL = testUrl;
  const { sql, closeDb } = await import("../../../db/index.js");
  const [database] = await sql`SELECT current_database() AS name`;
  assert.match(database?.name ?? "", /^orbin_agent_test_[a-z0-9_]+$/, "Use a disposable test database");
  try {
    await sql.unsafe(`
      CREATE EXTENSION IF NOT EXISTS pgcrypto;
      CREATE OR REPLACE FUNCTION doable_current_user_id() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
      CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS projects (id uuid PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS ai_sessions (
        id uuid PRIMARY KEY, project_id text NOT NULL, user_id text NOT NULL, copilot_session_id text
      );
      CREATE TABLE IF NOT EXISTS ai_messages (
        id uuid PRIMARY KEY, session_id uuid REFERENCES ai_sessions(id), role text NOT NULL,
        content text, encrypted_content text, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS ai_active_streams (
        project_id text PRIMARY KEY, message_id text NOT NULL, started_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    for (const file of ["103_agent_continuation.sql", "104_agent_approvals.sql", "105_chat_stream_lease.sql"]) {
      await sql.unsafe(await readFile(new URL(`../../../db/migrations/${file}`, import.meta.url), "utf8"));
    }
    const { withAgentApprovals, registerApprovalEmitter, decideApproval, getApproval,
      executeApproval, claimApprovalContinuation } = await import("../agent-approvals.js");
    const { createMessageTimeline, readMessageTimelines } = await import("../message-timeline.js");
    const project = randomUUID(), user = randomUUID(), session = randomUUID(), message = randomUUID();
    const sdkSession = randomUUID();
    await sql`INSERT INTO users (id) VALUES (${user})`;
    await sql`INSERT INTO projects (id) VALUES (${project})`;
    await sql`INSERT INTO ai_sessions (id, project_id, user_id, copilot_session_id)
      VALUES (${session}, ${project}, ${user}, ${sdkSession})`;
    await sql`INSERT INTO ai_messages (id, session_id, role, content, agent_status)
      VALUES (${message}, ${session}, 'assistant', '', 'running')`;

    const journal = createMessageTimeline(message);
    const writes = [journal.append("text_delta", "Before"), journal.append("tool_call", { name: "edit_file" }),
      journal.append("tool_result", { name: "edit_file", success: true }), journal.append("text_delta", "After")];
    assert.equal(await journal.finish(), true);
    await Promise.all(writes);
    assert.deepEqual((await readMessageTimelines([message])).get(message)?.map(p => p.type),
      ["text", "tool_call", "tool_result", "text"]);

    let calls = 0;
    const tool: Tool = { name: "run_supabase_migration", handler: async () => { calls++; return { success: true, message: "Applied" }; } };
    const wrapped = withAgentApprovals([tool], project, user)[0]!;
    let notify!: (approval: AgentApproval) => void;
    const nextApproval = new Promise<AgentApproval>(resolve => { notify = resolve; });
    const unregister = registerApprovalEmitter(project, user, notify);
    const args = { sql: "CREATE TABLE example(id integer)" };
    const invocation: ToolInvocation = { sessionId: sdkSession, toolCallId: randomUUID(), toolName: tool.name, arguments: args };
    const waiting = wrapped.handler(args, invocation);
    const approval = await nextApproval;
    unregister();
    assert.equal((await getApproval(approval.id, project, randomUUID())), null);
    // Set the decision without starting the production tool resolver.
    await sql`UPDATE ai_agent_approvals SET status = 'approved' WHERE id = ${approval.id}`;
    await Promise.all([
      executeApproval(approval.id, project, user, async () => tool),
      executeApproval(approval.id, project, user, async () => tool),
    ]);
    assert.deepEqual(await waiting, { success: true, message: "Applied" });
    assert.equal(calls, 1);
    await executeApproval(approval.id, project, user, async () => tool);
    assert.equal(calls, 1);

    const pendingId = randomUUID();
    const payload = JSON.stringify({ args, invocation });
    await sql`INSERT INTO ai_agent_approvals
      (id, project_id, user_id, message_id, sdk_session_id, tool_call_id, tool_name, runner_instance,
       runner_lease_until, payload_hash, content, status, expires_at, lease_until)
      VALUES (${pendingId}, ${project}, ${user}, ${message}, ${sdkSession}, ${randomUUID()},
        'run_supabase_migration', 'old-process', now() - interval '1 minute', 'test', ${payload},
        'executing', now() + interval '1 hour', now() - interval '1 minute')`;
    assert.equal((await getApproval(pendingId, project, user))?.status, "uncertain");
    await executeApproval(pendingId, project, user, async () => tool);
    assert.equal(calls, 1);
    assert.equal(await claimApprovalContinuation(pendingId, project, user), null);

    const deniedId = randomUUID();
    await sql`INSERT INTO ai_agent_approvals
      (id, project_id, user_id, message_id, sdk_session_id, tool_call_id, tool_name, runner_instance,
       runner_lease_until, payload_hash, content, expires_at)
      VALUES (${deniedId}, ${project}, ${user}, ${message}, ${sdkSession}, ${randomUUID()},
        'run_supabase_migration', 'old-process', now() - interval '1 minute', 'test', ${payload},
        now() + interval '1 hour')`;
    assert.equal((await decideApproval(deniedId, project, user, false))?.status, "denied");
    assert.ok(await claimApprovalContinuation(deniedId, project, user));
    assert.equal(await claimApprovalContinuation(deniedId, project, user), null);
  } finally { await closeDb(); }
});
