import type { Tool } from "@github/copilot-sdk";
import { sql } from "../../db/index.js";
import { ENCRYPTION_KEY } from "../../lib/secrets.js";
import { fingerprintToolArguments, runJournaledTool, type JournalKey } from "./execution-journal.js";
import { createDatabaseJournal, type JournalSql } from "./agent-tool-journal-store.js";

const databaseJournal = createDatabaseJournal(sql as unknown as JournalSql, ENCRYPTION_KEY);

/** Journal Orbin-registered tools at the execution boundary. SDK built-ins use
 * their own permission boundary and are not covered by this wrapper. */
export function withAgentToolJournal(tools: Tool[], projectId: string, userId: string): Tool[] {
  return tools.map(tool => ({
    ...tool,
    handler: async (args, invocation) => {
      if (!invocation?.sessionId || !invocation.toolCallId || invocation.sessionId.length > 512 || invocation.toolCallId.length > 512) {
        throw new Error("A stable agent session and tool call ID are required.");
      }
      const key: JournalKey = {
        projectId, userId, sessionId: invocation.sessionId, callId: invocation.toolCallId,
        toolName: tool.name, hash: fingerprintToolArguments(args ?? {}),
      };
      return runJournaledTool(databaseJournal, key, async () => tool.handler(args, invocation));
    },
  }));
}
