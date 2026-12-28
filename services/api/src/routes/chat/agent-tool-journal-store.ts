import type { ToolJournal } from "./execution-journal.js";

export type JournalSql = (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>>;

/** Kept injectable so the real PostgreSQL statements can be exercised in isolation. */
export function createDatabaseJournal(query: JournalSql, keyMaterial: string): ToolJournal {
  return {
  async claim(key) {
    const [claimed] = await query`INSERT INTO ai_agent_tool_journal
      (project_id, user_id, sdk_session_id, tool_call_id, tool_name, arguments_hash, status)
      SELECT ${key.projectId}, ${key.userId}, ${key.sessionId}, ${key.callId}, ${key.toolName}, ${key.hash}, 'running'
      WHERE EXISTS (SELECT 1 FROM ai_sessions WHERE project_id = ${key.projectId}
        AND user_id = ${key.userId} AND copilot_session_id = ${key.sessionId})
      ON CONFLICT DO NOTHING RETURNING tool_call_id`;
    if (claimed) return { acquired: true };
    const [row] = await query`SELECT tool_name, arguments_hash, status,
      CASE WHEN result_encrypted IS NOT NULL THEN pgp_sym_decrypt(result_encrypted, ${keyMaterial}::text) END AS result
      FROM ai_agent_tool_journal WHERE project_id = ${key.projectId} AND user_id = ${key.userId}
        AND sdk_session_id = ${key.sessionId} AND tool_call_id = ${key.callId}`;
    if (!row || typeof row.tool_name !== "string" || typeof row.arguments_hash !== "string" ||
      (row.status !== "running" && row.status !== "completed" && row.status !== "uncertain")) {
      throw new Error("No authorized agent session is available for this tool.");
    }
    return { acquired: false, entry: {
      toolName: row.tool_name, hash: row.arguments_hash, status: row.status,
      ...(row.status === "completed" && typeof row.result === "string"
        ? { result: (JSON.parse(row.result) as { value?: unknown }).value } : {}),
    } };
  },
  async complete(key, result) {
    const payload = JSON.stringify({ value: result });
    if (Buffer.byteLength(payload) > 1024 * 1024) throw new Error("Tool result exceeds journal limit.");
    const [updated] = await query`UPDATE ai_agent_tool_journal SET status = 'completed', finished_at = now(),
      result_encrypted = pgp_sym_encrypt(${payload}::text, ${keyMaterial}::text)
      WHERE project_id = ${key.projectId} AND user_id = ${key.userId} AND sdk_session_id = ${key.sessionId}
        AND tool_call_id = ${key.callId} AND arguments_hash = ${key.hash} AND status = 'running'
      RETURNING tool_call_id`;
    if (!updated) throw new Error("Tool journal claim was lost.");
  },
  async uncertain(key) {
    await query`UPDATE ai_agent_tool_journal SET status = 'uncertain', finished_at = now()
      WHERE project_id = ${key.projectId} AND user_id = ${key.userId} AND sdk_session_id = ${key.sessionId}
        AND tool_call_id = ${key.callId} AND arguments_hash = ${key.hash} AND status = 'running'`;
  },
  };
}
