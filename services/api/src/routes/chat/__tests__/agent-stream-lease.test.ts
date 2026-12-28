import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { claimAgentStream } from "../agent-stream-lease.js";

test("restart recovery replaces only the expired stream owning the approval", async () => {
  const db = new PGlite();
  const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) => {
    const statement = parts.map((part, i) => part + (i < values.length ? `$${i + 1}` : "")).join("");
    return (await db.query(statement, values)).rows;
  }) as unknown as Parameters<typeof claimAgentStream>[0];
  const project = "00000000-0000-0000-0000-000000000001";
  const user = "00000000-0000-0000-0000-000000000002";
  const message = "00000000-0000-0000-0000-000000000003";
  const approval = "00000000-0000-0000-0000-000000000004";
  const next = "00000000-0000-0000-0000-000000000005";
  const other = "00000000-0000-0000-0000-000000000006";
  try {
    await db.exec(`CREATE TABLE ai_active_streams (project_id uuid PRIMARY KEY, message_id uuid,
      user_id uuid, assistant_message_id uuid, started_at timestamptz DEFAULT now(), heartbeat_at timestamptz);
      CREATE TABLE ai_agent_approvals (id uuid PRIMARY KEY, project_id uuid, user_id uuid, message_id uuid,
        runner_lease_until timestamptz, delivered_at timestamptz, continuation_claimed_at timestamptz, status text);
      INSERT INTO ai_active_streams VALUES ('${project}', '${message}', '${user}', '${message}', now(), now());
      INSERT INTO ai_agent_approvals VALUES ('${approval}', '${project}', '${user}', '${message}', now(), NULL, NULL, 'completed');`);
    assert.equal(await claimAgentStream(sql, project, user, next, approval), false);
    await db.exec("UPDATE ai_active_streams SET heartbeat_at = now() - interval '45 seconds';");
    assert.equal(await claimAgentStream(sql, project, other, next, approval), false);
    assert.equal(await claimAgentStream(sql, project, user, next), false);
    await db.exec("UPDATE ai_agent_approvals SET runner_lease_until = now() + interval '1 minute';");
    assert.equal(await claimAgentStream(sql, project, user, next, approval), false);
    await db.exec("UPDATE ai_agent_approvals SET runner_lease_until = now() - interval '1 minute';");
    assert.equal(await claimAgentStream(sql, project, user, next, approval), true);
    assert.equal(await claimAgentStream(sql, project, user, message, approval), false);
  } finally { await db.close(); }
});
