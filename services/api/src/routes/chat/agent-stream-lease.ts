import type { sql as databaseSql } from "../../db/index.js";

/** Claim a stream or replace only the abandoned stream owning this approval. */
export async function claimAgentStream(
  sql: typeof databaseSql, projectId: string, userId: string, messageId: string, resumeApprovalId?: string,
): Promise<boolean> {
  const [claim] = await sql`INSERT INTO ai_active_streams (project_id, message_id, user_id, heartbeat_at)
    VALUES (${projectId}, ${messageId}, ${userId}, now())
    ON CONFLICT (project_id) DO UPDATE SET message_id = EXCLUDED.message_id, user_id = EXCLUDED.user_id,
      assistant_message_id = NULL, started_at = now(), heartbeat_at = now()
    WHERE ai_active_streams.heartbeat_at < now() - interval '2 minutes'
       OR (ai_active_streams.heartbeat_at < now() - interval '30 seconds'
         AND EXISTS (SELECT 1 FROM ai_agent_approvals a
           WHERE a.id = ${resumeApprovalId ?? null}::uuid
             AND a.project_id = ${projectId} AND a.user_id = ${userId}
             AND a.message_id = ai_active_streams.assistant_message_id
             AND a.runner_lease_until < now() AND a.delivered_at IS NULL
             AND a.continuation_claimed_at IS NULL
             AND a.status IN ('completed','failed','denied','expired')))
    RETURNING message_id`;
  return !!claim;
}
