import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import type { Tool, ToolInvocation } from "@github/copilot-sdk";
import { createAgentApprovalService } from "../agent-approvals.js";
import { isJournaledOrReadOnlyTool, requiresAgentApproval } from "../agent-approval-policy.js";

const project = "00000000-0000-0000-0000-000000000001";
const user = "00000000-0000-0000-0000-000000000002";
const other = "00000000-0000-0000-0000-000000000003";
const session = "00000000-0000-0000-0000-000000000004";
const message = "00000000-0000-0000-0000-000000000005";

// Minimal postgres.js-style tagged fragments, executed against real PostgreSQL
// in PGlite. Nested fragments are parameterized just like ordinary values.
class Fragment {
  constructor(readonly parts: Array<string | { value: unknown }>, private readonly db: PGlite) {}
  then(resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) {
    const values: unknown[] = [];
    const statement = this.parts.map(part => {
      if (typeof part === "string") return part;
      values.push(part.value);
      return "$" + values.length;
    }).join("");
    return this.db.query(statement, values).then(result => resolve(result.rows), reject);
  }
}

function makeSql(db: PGlite): Parameters<typeof createAgentApprovalService>[0] {
  const tag = (strings: TemplateStringsArray | string | string[], ...values: unknown[]) => {
    if (typeof strings === "string") {
      assert.match(strings, /^[a-z_]+$/);
      return new Fragment(['"' + strings + '"'], db);
    }
    if (!("raw" in strings)) {
      const parts: Fragment["parts"] = ["("];
      strings.forEach((value, i) => { if (i) parts.push(", "); parts.push({ value }); });
      return new Fragment([...parts, ")"], db);
    }
    const parts: Fragment["parts"] = [strings[0] ?? ""];
    values.forEach((value, i) => {
      if (value instanceof Fragment) parts.push(...value.parts);
      else parts.push({ value });
      parts.push(strings[i + 1] ?? "");
    });
    return new Fragment(parts, db);
  };
  return tag as unknown as Parameters<typeof createAgentApprovalService>[0];
}

test("approvals survive a service restart without repeating effects", async () => {
  assert.equal(requiresAgentApproval("read_file"), false);
  assert.equal(isJournaledOrReadOnlyTool("view", []), true);
  assert.equal(isJournaledOrReadOnlyTool("edit", [{ name: "edit_file" }]), false);
  assert.equal(isJournaledOrReadOnlyTool("bash", [{ name: "bash" }]), true);
  for (const name of ["bash", "install_package", "run_supabase_migration", "mcp_external_write", "integration_action"]) {
    assert.equal(requiresAgentApproval(name), true);
  }
  const db = new PGlite({ extensions: { pgcrypto } });
  const oldEncryption = process.env.ORBIN_ENCRYPT_AI_MESSAGES;
  process.env.ORBIN_ENCRYPT_AI_MESSAGES = "0";
  try {
    await db.exec(`
      CREATE EXTENSION pgcrypto;
      CREATE TABLE projects (id uuid PRIMARY KEY);
      CREATE TABLE users (id uuid PRIMARY KEY);
      CREATE TABLE ai_sessions (id uuid PRIMARY KEY, project_id uuid, user_id uuid, copilot_session_id text);
      CREATE TABLE ai_messages (id uuid PRIMARY KEY, session_id uuid, role text, content text,
        encrypted_content text, agent_status text, created_at timestamptz DEFAULT now());
      CREATE FUNCTION doable_current_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
      INSERT INTO projects VALUES ('${project}');
      INSERT INTO users VALUES ('${user}'), ('${other}');
      INSERT INTO ai_sessions VALUES ('${session}', '${project}', '${user}', 'sdk');
      INSERT INTO ai_messages (id, session_id, role, content, agent_status, created_at) VALUES
        ('00000000-0000-0000-0000-000000000006', '${session}', 'user', 'Create a page', NULL, now() - interval '1 minute'),
        ('${message}', '${session}', 'assistant', NULL, 'running', now());
    `);
    await db.exec(await readFile(new URL("../../../db/migrations/104_agent_approvals.sql", import.meta.url), "utf8"));
    const sql = makeSql(db);
    const before = createAgentApprovalService(sql);
    const after = createAgentApprovalService(sql);
    const invocation = (toolCallId: string) => ({ sessionId: "sdk", toolCallId }) as ToolInvocation;
    const row = await before.requestApproval(project, user, "run_supabase_migration", { sql: "SELECT 1", password: "secret" }, invocation("one"));
    assert.equal(await after.getApproval(row.id, project, other), null);
    assert.equal(await after.decideApproval(row.id, project, other, true, async () => {}), null);
    assert.deepEqual((await after.getApproval(row.id, project, user))?.details, { sql: "SELECT 1" });
    const encrypted = await db.query<{ content: string | null; encrypted_content: string | null }>("SELECT content, encrypted_content FROM ai_agent_approvals");
    assert.equal(encrypted.rows[0]!.content, null);
    assert.ok(!encrypted.rows[0]!.encrypted_content!.includes("SELECT 1"));

    await after.decideApproval(row.id, project, user, true, async () => {});
    let executions = 0;
    const resolveTool = async () => ({ name: "run_supabase_migration", handler: async () => {
      executions++; return { success: true, message: "Applied" };
    } }) as unknown as Tool;
    await Promise.all([
      after.executeApproval(row.id, project, user, resolveTool),
      before.executeApproval(row.id, project, user, resolveTool),
    ]);
    assert.equal(executions, 1);
    assert.equal((await after.getApproval(row.id, project, user))?.status, "completed");
    await db.query("UPDATE ai_agent_approvals SET runner_lease_until = now() - interval '1 minute' WHERE id = $1", [row.id]);
    const resumed = await after.claimApprovalContinuation(row.id, project, user);
    assert.match(resumed ?? "", /Create a page/);
    assert.match(resumed ?? "", /Do not repeat the action/);
    assert.equal(await before.claimApprovalContinuation(row.id, project, user), null);

    await db.query("UPDATE ai_messages SET agent_status = 'running' WHERE id = $1", [message]);
    let notify!: (approval: { id: string }) => void;
    const emitted = new Promise<{ id: string }>(resolve => { notify = resolve; });
    const unregister = before.registerApprovalEmitter(project, user, notify);
    const sourceTool = await resolveTool();
    const wrapped = before.withAgentApprovals([sourceTool], project, user)[0]!;
    const waiting = wrapped.handler({ sql: "SELECT 2" }, invocation("five"));
    const event = await emitted;
    unregister();
    await after.decideApproval(event.id, project, user, true, async () => {});
    await after.executeApproval(event.id, project, user, resolveTool);
    assert.deepEqual(await waiting, { success: true, message: "Applied" });
    assert.equal(executions, 2);

    await db.query("UPDATE ai_messages SET agent_status = 'running' WHERE id = $1", [message]);
    const bash = { name: "bash", handler: async () => {
      executions++; return { success: true, output: "build passed" };
    } } as unknown as Tool;
    const requested = await before.requestApproval(project, user, "bash", { command: "npm run build" }, invocation("six"));
    await after.decideApproval(requested.id, project, user, true, async () => {});
    await after.executeApproval(requested.id, project, user, async () => bash);
    assert.equal(executions, 3);
    await db.query("UPDATE ai_agent_approvals SET runner_lease_until = now() - interval '1 minute' WHERE id = $1", [requested.id]);
    assert.match(await after.claimApprovalContinuation(requested.id, project, user) ?? "", /build passed/);
    const replay = after.withAgentApprovals([bash], project, user, "agent", requested.id)[0]!;
    assert.deepEqual(await replay.handler({ command: "npm run build" }, invocation("seven")), { success: true, output: "build passed" });
    assert.equal(executions, 3, "the resumed model must not repeat the approved action");

    await db.query("UPDATE ai_messages SET agent_status = 'running' WHERE id = $1", [message]);
    const denied = await before.requestApproval(project, user, "run_supabase_migration", {}, invocation("two"));
    assert.equal((await after.decideApproval(denied.id, project, user, false))?.status, "denied");
    await after.executeApproval(denied.id, project, user, resolveTool);
    const expired = await before.requestApproval(project, user, "run_supabase_migration", {}, invocation("three"));
    await db.query("UPDATE ai_agent_approvals SET expires_at = now() - interval '1 minute' WHERE id = $1", [expired.id]);
    assert.equal((await after.getApproval(expired.id, project, user))?.status, "expired");
    const uncertain = await before.requestApproval(project, user, "run_supabase_migration", {}, invocation("four"));
    await db.query("UPDATE ai_agent_approvals SET status = 'executing', lease_until = now() - interval '1 minute' WHERE id = $1", [uncertain.id]);
    assert.equal((await after.getApproval(uncertain.id, project, user))?.status, "uncertain");
    await after.executeApproval(uncertain.id, project, user, resolveTool);
    assert.equal(await after.claimApprovalContinuation(uncertain.id, project, user), null);
    assert.equal(executions, 3);
  } finally {
    if (oldEncryption === undefined) delete process.env.ORBIN_ENCRYPT_AI_MESSAGES;
    else process.env.ORBIN_ENCRYPT_AI_MESSAGES = oldEncryption;
    await db.close();
  }
});
