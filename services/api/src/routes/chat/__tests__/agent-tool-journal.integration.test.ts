import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { createDatabaseJournal, type JournalSql } from "../agent-tool-journal-store.js";
import { runJournaledTool } from "../execution-journal.js";

const project = "00000000-0000-0000-0000-000000000001";
const user = "00000000-0000-0000-0000-000000000002";
const other = "00000000-0000-0000-0000-000000000003";
const key = { projectId: project, userId: user, sessionId: "session", callId: "call", toolName: "write_file", hash: "hash" };

test("PostgreSQL journal encrypts results, rejects cross-tenant claims and replays without executing", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(`
      CREATE EXTENSION pgcrypto;
      CREATE TABLE projects (id uuid PRIMARY KEY);
      CREATE TABLE users (id uuid PRIMARY KEY);
      CREATE TABLE ai_sessions (project_id uuid, user_id uuid, copilot_session_id text);
      CREATE FUNCTION doable_current_user_id() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('orbin.test_user', true), '')::uuid $$;
      INSERT INTO projects VALUES ('${project}');
      INSERT INTO users VALUES ('${user}'), ('${other}');
      INSERT INTO ai_sessions VALUES ('${project}', '${user}', 'session');
    `);
    const migration = await readFile(new URL("../../../db/migrations/109_agent_tool_journal.sql", import.meta.url), "utf8");
    await db.exec(migration);
    const query: JournalSql = async (strings, ...values) => {
      const statement = strings.reduce((text, part, i) => text + (i ? "$" + i : "") + part, "");
      return (await db.query<Record<string, unknown>>(statement, values)).rows;
    };
    const journal = createDatabaseJournal(query, "isolated-test-key");
    let executions = 0;
    const execute = async () => { executions++; return { secret: "sensitive-result" }; };
    assert.deepEqual(await runJournaledTool(journal, key, execute), { secret: "sensitive-result" });
    assert.deepEqual(await runJournaledTool(journal, key, execute), { secret: "sensitive-result" });
    assert.equal(executions, 1);
    const stored = await db.query<{ ciphertext: string }>("SELECT encode(result_encrypted, 'escape') AS ciphertext FROM ai_agent_tool_journal");
    assert.ok(!stored.rows[0]!.ciphertext.includes("sensitive-result"));
    await assert.rejects(runJournaledTool(journal, { ...key, userId: other }, execute), /authorized agent session/);
    await assert.rejects(runJournaledTool(journal, { ...key, hash: "changed" }, execute), /does not match/);
    await journal.claim({ ...key, callId: "interrupted" });
    await assert.rejects(runJournaledTool(journal, { ...key, callId: "interrupted" }, execute), /unknown/);
    assert.equal(executions, 1);
    await db.exec(`
      CREATE ROLE journal_reader NOLOGIN;
      GRANT USAGE ON SCHEMA public TO journal_reader;
      GRANT SELECT, INSERT ON ai_agent_tool_journal TO journal_reader;
      SET ROLE journal_reader;
      SET orbin.test_user = '${other}';
    `);
    const hidden = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM ai_agent_tool_journal");
    assert.equal(hidden.rows[0]?.count, 0);
    await assert.rejects(db.query(`INSERT INTO ai_agent_tool_journal
      (project_id, user_id, sdk_session_id, tool_call_id, tool_name, arguments_hash, status)
      VALUES ('${project}', '${user}', 'session', 'forbidden', 'write_file', 'hash', 'running')`), /row-level security/i);
    await db.exec("RESET ROLE");
  } finally { await db.close(); }
});
