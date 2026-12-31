import { messageContentColumnAndValue, selectMessageContent } from "@orbin/db";
import type { AgentTimelinePart } from "@orbin/shared/types/agent-timeline";
import { sql } from "../../db/index.js";
import { appendTimelineParts, TimelineWriter } from "./timeline-parts.js";
import type { AgentTurnStatus } from "./agent-lifecycle.js";

export function createMessageTimeline(messageId: string): TimelineWriter {
  return new TimelineWriter(async ({ firstSeq, lastSeq, parts }) => {
    const { column, value } = messageContentColumnAndValue(sql, JSON.stringify(parts));
    const target = column === "content" ? "content" : "encrypted_content";
    await sql`INSERT INTO ai_message_parts (message_id, first_seq, last_seq, ${sql(target)})
      VALUES (${messageId}, ${firstSeq}, ${lastSeq}, ${value})`;
  });
}

export async function setAgentTurnStatus(
  messageId: string | undefined, status: AgentTurnStatus, timelineComplete = false,
): Promise<void> {
  if (!messageId) return;
  await sql`UPDATE ai_messages SET agent_status = ${status}, timeline_complete = ${timelineComplete}
    WHERE id = ${messageId} AND (agent_status IS NULL OR agent_status IN ('running','awaiting_approval')
      OR agent_status = ${status})`;
}

export async function readMessageTimelines(ids: string[]): Promise<Map<string, AgentTimelinePart[]>> {
  const result = new Map<string, AgentTimelinePart[]>();
  if (!ids.length) return result;
  const rows = await sql<Array<{ message_id: string; content: string }>>`
    SELECT message_id, ${selectMessageContent(sql)} AS content
    FROM ai_message_parts WHERE message_id IN ${sql(ids)}
    ORDER BY message_id, first_seq
  `;
  for (const row of rows) {
    try {
      const parts: unknown = JSON.parse(row.content);
      if (Array.isArray(parts)) {
        const timeline = result.get(row.message_id) ?? [];
        appendTimelineParts(timeline, parts as AgentTimelinePart[]);
        result.set(row.message_id, timeline);
      }
    } catch {
      console.warn("[Chat] Invalid stored timeline batch", row.message_id);
    }
  }
  return result;
}
