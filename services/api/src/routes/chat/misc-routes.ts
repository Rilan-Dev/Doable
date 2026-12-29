/**
 * Miscellaneous small chat routes: ai-status, traces/live, chat/status,
 * chat/history, clear chat, abort, models, auth-status.
 */
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { sql } from "../../db/index.js";
import { getCopilotEngine } from "../../ai/providers/copilot.js";
import { getCopilotManager } from "../../ai/providers/copilot-manager.js";
import { getActiveTrace } from "../../ai/trace-collector.js";
import { selectMessageContent } from "@orbin/db";
import { PLATFORM_CHAT_MODEL } from "../../ai/engine-resolver.js";
import { REASONING_EFFORTS } from "@orbin/shared/types/reasoning";
import { authMiddleware, type AuthEnv } from "../../middleware/auth.js";
import { projectSessions, activeRequests, chatSessionKey } from "./session-state.js";
import { readStreamBuffer } from "./stream-buffer.js";
import { resolveUserInput } from "./user-input-registry.js";
import { readMessageTimelines } from "./message-timeline.js";
import { getApproval, decideApproval, listMessageApprovals } from "./agent-approvals.js";
import { isProjectIdValid } from "../projects/helpers.js";

interface HistoryMessage {
  id: string;
  created_at: Date;
  agent_status?: string | null;
  timeline_complete?: boolean;
  [key: string]: unknown;
}

async function attachTimelines<T extends HistoryMessage>(messages: T[], projectId: string, userId: string) {
  const ids = messages.filter(m => m.timeline_complete || Boolean(m.agent_status)).map(m => m.id);
  const [timelines, approvals] = await Promise.all([
    readMessageTimelines(ids), listMessageApprovals(messages.map(m => m.id), projectId, userId),
  ]);
  return messages.map(m => ({ ...m,
    ...(timelines.has(m.id) ? { timeline: timelines.get(m.id) } : {}),
    ...(approvals.has(m.id) ? { approvals: approvals.get(m.id) } : {}),
  }));
}


export function registerMiscRoutes(app: Hono<AuthEnv>) {
  app.get("/projects/:id/chat/approvals/:approvalId", async (c) => {
    const id = c.req.param("approvalId");
    if (!isProjectIdValid(id)) return c.json({ error: "Invalid approval id" }, 400);
    const approval = await getApproval(id, c.req.param("id"), c.get("userId")!);
    return approval ? c.json({ data: approval }) : c.json({ error: "Approval not found" }, 404);
  });
  app.post("/projects/:id/chat/approvals/:approvalId/decision", async (c) => {
    const id = c.req.param("approvalId");
    if (!isProjectIdValid(id)) return c.json({ error: "Invalid approval id" }, 400);
    const body = await c.req.json().catch(() => null) as { approve?: unknown } | null;
    if (typeof body?.approve !== "boolean") return c.json({ error: "A boolean decision is required" }, 400);
    const approval = await decideApproval(id, c.req.param("id"), c.get("userId")!, body.approve);
    return approval ? c.json({ data: approval }) : c.json({ error: "Approval not found" }, 404);
  });
  // ─── POST /projects/:id/chat/user-input ──
  // Answer a blocking "ask the user" prompt raised by a tool mid-turn (e.g.
  // the NotebookLM duplicate-notebook / infographic-reuse forks). Resolves the
  // paused tool handler so the SAME streaming turn continues — this is NOT a
  // new chat message. authMiddleware for /projects/:id/chat/* is applied in
  // the chat index router.
  app.post("/projects/:id/chat/user-input", async (c) => {
    const projectId = c.req.param("id");
    let body: { requestId?: string; value?: string; freeform?: boolean };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ ok: false, error: "invalid JSON body" }, 400);
    }
    const requestId = typeof body.requestId === "string" ? body.requestId : "";
    const value = typeof body.value === "string" ? body.value : "";
    const freeform = body.freeform === true;
    if (!requestId) return c.json({ ok: false, error: "requestId required" }, 400);
    const accepted = resolveUserInput(requestId, value, freeform, projectId, c.get("userId"));
    // 409 (not 404) so the client can distinguish "already answered / expired"
    // from a bad route, and show a gentle "this prompt is no longer active".
    if (!accepted) return c.json({ ok: false, error: "no matching pending request" }, 409);
    return c.json({ ok: true });
  });

  // ─── GET /projects/:id/ai-status ──
  app.use("/projects/:id/ai-status", authMiddleware);
  app.get("/projects/:id/ai-status", async (c) => {
    const projectId = c.req.param("id");
    const active = activeRequests.get(projectId);
    if (active?.userId === c.get("userId")) {
      return c.json({ active: true, mode: active.mode, startedAt: active.startedAt, elapsed: Date.now() - active.startedAt });
    }
    return c.json({ active: false });
  });

  // ─── GET /projects/:id/traces/live ──
  app.use("/projects/:id/traces/live", authMiddleware);
  app.get("/projects/:id/traces/live", async (c) => {
    const projectId = c.req.param("id");
    const active = getActiveTrace(projectId);
    if (active) {
      return c.json({ active: true, events: active.getEvents(), summary: active.getSummary() });
    }
    try {
      const [row] = await sql`
        SELECT id, events, status, duration_ms, tool_call_count, auto_continue_count,
               thinking_chars, response_chars, turn_started_at, turn_ended_at, error_message
        FROM chat_traces WHERE project_id = ${projectId}
        ORDER BY created_at DESC LIMIT 1
      `;
      if (row) return c.json({ active: false, trace: row });
    } catch { /* non-critical */ }
    return c.json({ active: false, trace: null });
  });

  // ─── GET /projects/:id/chat/status ──
  app.get("/projects/:id/chat/status", async (c) => {
    const projectId = c.req.param("id");
    try {
      const [row] = await sql`SELECT message_id, assistant_message_id, started_at, heartbeat_at FROM ai_active_streams
        WHERE project_id = ${projectId} AND user_id = ${c.get("userId")!}`;
      if (row) {
        const age = Date.now() - new Date(row.heartbeat_at).getTime();
        if (age > 2 * 60 * 1000) {
          const [expired] = await sql`
            WITH expired AS (
              DELETE FROM ai_active_streams
              WHERE project_id = ${projectId} AND user_id = ${c.get("userId")!}
                AND message_id = ${row.message_id} AND heartbeat_at < now() - interval '2 minutes'
              RETURNING message_id, assistant_message_id
            ), stopped AS (
              UPDATE ai_messages SET agent_status = 'blocked', timeline_complete = false
              WHERE id IN (SELECT assistant_message_id FROM expired) AND agent_status = 'running'
              RETURNING id
            )
            SELECT message_id FROM expired
          `;
          if (expired) return c.json({ streaming: false });
        }
        return c.json({ streaming: true, messageId: row.message_id, assistantMessageId: row.assistant_message_id, startedAt: row.started_at });
      }
      return c.json({ streaming: false });
    } catch {
      return c.json({ streaming: false });
    }
  });

  // ─── GET /projects/:id/chat/stream-resume ──
  // Replay buffered SSE events for an in-flight generation after a client
  // refresh/disconnect. Does NOT affect backend generation (which runs
  // detached from the HTTP request). Returns monotonically-numbered events
  // with `seq > lastSeq`, then a terminal `complete` once generation ends.
  //
  // Query params:
  //   - messageId (required): ephemeral messageId from /chat/status
  //   - lastSeq (optional, default 0): highest seq already seen by client
  //
  // Terminal events (exactly one):
  //   - {type: "complete"}        — buffer marked done
  //   - {type: "already_complete"} — no buffer, but a saved message exists
  //                                  (client should fall back to /chat/history)
  //   - {type: "no_buffer"}        — no buffer and no saved message
  app.get("/projects/:id/chat/stream-resume", async (c) => {
    const projectId = c.req.param("id");
    const messageId = c.req.query("messageId");
    const lastSeqRaw = c.req.query("lastSeq");
    const lastSeq = Math.max(0, parseInt(lastSeqRaw ?? "0", 10) || 0);

    if (!messageId) {
      return c.json({ error: "messageId query param required" }, 400);
    }

    c.header("X-Accel-Buffering", "no");

    return streamSSE(c, async (stream) => {
      let cursor = lastSeq;
      let clientGone = false;
      c.req.raw.signal.addEventListener("abort", () => { clientGone = true; });

      // Safety cap — keep the loop from running indefinitely if something
      // upstream forgets to mark the buffer done.
      const MAX_WALL_MS = 10 * 60_000; // 10 min (matches ACTIVE_TTL_MS)
      const startedAt = Date.now();
      let missingBufferSince: number | undefined;

      while (!clientGone) {
        if (Date.now() - startedAt > MAX_WALL_MS) {
          try {
            await stream.writeSSE({ data: JSON.stringify({ type: "resume_timeout" }) });
          } catch { /* ignore */ }
          return;
        }

        const buf = await readStreamBuffer(messageId);

        if (buf && (buf.projectId !== projectId || buf.userId !== c.get("userId"))) {
          await stream.writeSSE({ data: JSON.stringify({ type: "no_buffer" }) });
          return;
        }

        if (!buf) {
          // Buffer missing — decide between three cases.
          // messageId here is the ephemeral stream id (NOT ai_messages.id), so
          // we check ai_active_streams to distinguish "still starting" from
          // "already completed".
          try {
            const [active] = await sql`
              SELECT message_id FROM ai_active_streams
              WHERE project_id = ${projectId} AND message_id = ${messageId} AND user_id = ${c.get("userId")!}
              LIMIT 1
            `;
            if (active) {
              // Allow the initial buffer write to settle. After a process
              // restart the active row can outlive the in-memory buffer.
              missingBufferSince ??= Date.now();
              if (Date.now() - missingBufferSince > 2000) {
                await stream.writeSSE({ data: JSON.stringify({ type: "no_buffer" }) });
                return;
              }
              await new Promise((r) => setTimeout(r, 150));
              continue;
            }
            // Not actively streaming — either the message was finalized (common
            // case) or the stream is unknown. In both cases client should
            // fall back to /chat/history to pick up the persisted message.
            await stream.writeSSE({ data: JSON.stringify({ type: "already_complete" }) });
          } catch {
            await stream.writeSSE({ data: JSON.stringify({ type: "no_buffer" }) });
          }
          return;
        }

        missingBufferSince = undefined;
        // Replay any new events with seq > cursor.
        for (const evt of buf.events) {
          if (evt.seq <= cursor) continue;
          try {
            await stream.writeSSE({
              data: JSON.stringify({ type: evt.type, data: evt.data, seq: evt.seq }),
            });
          } catch {
            clientGone = true;
            break;
          }
          cursor = evt.seq;
        }
        if (clientGone) return;

        if (buf.done) {
          try {
            const terminal: { type: string; error?: string } = { type: "complete" };
            if (buf.error) terminal.error = buf.error;
            await stream.writeSSE({ data: JSON.stringify(terminal) });
          } catch { /* ignore */ }
          return;
        }

        // Still generating — wait a tick and re-poll.
        await new Promise((r) => setTimeout(r, 150));
      }
    });
  });

  // ─── GET /projects/:id/chat/history ──
  // Supports cursor-based pagination:
  //   ?limit=50       — number of messages to return (default 50, max 200)
  //   ?before=<id>    — return messages older than this message id
  //   ?all=true       — return all messages (legacy compat, no pagination)
  app.get("/projects/:id/chat/history", async (c) => {
    const projectId = c.req.param("id");
    const beforeCursor = c.req.query("before") ?? null;
    const returnAll = c.req.query("all") === "true";
    const limit = Math.min(Math.max(parseInt(c.req.query("limit") ?? "50", 10) || 50, 1), 200);

    try {
      const [dbSession] = await sql`SELECT id FROM ai_sessions WHERE project_id = ${projectId}
        AND user_id = ${c.get("userId")!} ORDER BY updated_at DESC LIMIT 1`;
      if (!dbSession) return c.json({ data: [], hasMore: false });

      if (returnAll) {
        const messages = await sql<HistoryMessage[]>`
          SELECT id, role, ${selectMessageContent(sql)} AS content,
                 tool_calls, suggestions, tool_actions, attachments,
                 sent_by_user_id, display_name, user_color, created_at,
                 version_sha, had_tool_calls, thinking_content, agent_status, timeline_complete
          FROM ai_messages WHERE session_id = ${dbSession.id}
          ORDER BY created_at ASC
        `;
        return c.json({ data: await attachTimelines(messages, projectId, c.get("userId")!), hasMore: false });
      }

      // Cursor-based: get newest N messages (or N before cursor)
      let messages;
      if (beforeCursor) {
        messages = await sql<HistoryMessage[]>`
          SELECT id, role, ${selectMessageContent(sql)} AS content,
                 tool_calls, suggestions, tool_actions, attachments,
                 sent_by_user_id, display_name, user_color, created_at,
                 version_sha, had_tool_calls, thinking_content, agent_status, timeline_complete
          FROM ai_messages
          WHERE session_id = ${dbSession.id}
            AND created_at < (SELECT created_at FROM ai_messages WHERE id = ${beforeCursor} AND session_id = ${dbSession.id})
          ORDER BY created_at DESC
          LIMIT ${limit}
        `;
        // Reverse so oldest-first within the page
        messages = messages.reverse();
      } else {
        // Get the latest N messages
        messages = await sql<HistoryMessage[]>`
          SELECT id, role, ${selectMessageContent(sql)} AS content,
                 tool_calls, suggestions, tool_actions, attachments,
                 sent_by_user_id, display_name, user_color, created_at,
                 version_sha, had_tool_calls, thinking_content, agent_status, timeline_complete
          FROM ai_messages
          WHERE session_id = ${dbSession.id}
          ORDER BY created_at DESC
          LIMIT ${limit}
        `;
        messages = messages.reverse();
      }

      // Check if there are older messages
      const oldestInPage = messages[0];
      let hasMore = false;
      if (oldestInPage) {
        const [older] = await sql`
          SELECT 1 FROM ai_messages
          WHERE session_id = ${dbSession.id}
            AND created_at < ${oldestInPage.created_at}
          LIMIT 1
        `;
        hasMore = !!older;
      }

      return c.json({ data: await attachTimelines(messages, projectId, c.get("userId")!), hasMore });
    } catch (err) {
      console.warn("[Chat] Failed to load history from DB:", err);
      const sessionId = projectSessions.get(chatSessionKey(projectId, c.get("userId")!));
      if (!sessionId) return c.json({ data: [], hasMore: false });
      try {
        const engine = await getCopilotEngine();
        const messages = await engine.getSessionMessages(sessionId);
        return c.json({ data: messages, hasMore: false });
      } catch {
        return c.json({ data: [], hasMore: false });
      }
    }
  });

  // ─── DELETE /projects/:id/chat ──
  app.delete("/projects/:id/chat", async (c) => {
    const projectId = c.req.param("id");
    const userId = c.get("userId")!;
    const key = chatSessionKey(projectId, userId);
    const sessionId = projectSessions.get(key);
    if (sessionId) {
      try {
        const engine = await getCopilotEngine();
        await engine.deleteSession(sessionId);
      } catch { /* Ignore */ }
      projectSessions.delete(key);
    }
    try {
      const [dbSession] = await sql`SELECT id FROM ai_sessions WHERE project_id = ${projectId} AND user_id = ${userId} ORDER BY created_at DESC LIMIT 1`;
      if (dbSession) await sql`DELETE FROM ai_messages WHERE session_id = ${dbSession.id}`;
    } catch (e) {
      console.warn("[Chat] Failed to clear DB messages:", e);
    }
    return c.json({ data: { cleared: true } });
  });

  // ─── POST /projects/:id/chat/abort ──
  app.post("/projects/:id/chat/abort", async (c) => {
    const projectId = c.req.param("id");
    const userId = c.get("userId")!;
    const active = activeRequests.get(projectId);
    if (!active || active.userId !== userId) return c.json({ error: "No active turn for this user." }, 409);
    const sessionId = projectSessions.get(chatSessionKey(projectId, userId)) ?? projectSessions.get(chatSessionKey(projectId, userId, "visual-edit"));
    if (sessionId) {
      const engine = getCopilotManager().tryGetEngine(projectId);
      if (engine) {
        try { await engine.abortSession(sessionId); active.cancelRequested = true; }
        catch { return c.json({ error: "The agent could not be cancelled." }, 409); }
      }
    }
    return c.json({ data: { aborted: active.cancelRequested } });
  });

  // The platform exposes only the configured chat model.
  app.get("/ai/models", (c) => c.json({
    data: [{ id: PLATFORM_CHAT_MODEL, name: "GPT-6 Luna", supportedReasoningEfforts: REASONING_EFFORTS }],
  }));

  // ─── GET /chat/modes ──
  // BUG-AI-018: expose the canonical list of chat modes so the UI doesn't
  // have to hard-code them (and tester tooling can introspect them). The
  // four entries here MUST match the `mode` z.enum in send-handler.ts
  // (sendMessageSchema) — keep them in sync if a new mode is added.
  app.get("/chat/modes", async (c) => {
    return c.json({
      data: [
        {
          id: "agent",
          label: "Agent",
          description: "AI builds, edits, and runs your project using tools.",
          default: true,
        },
        {
          id: "plan",
          label: "Plan",
          description: "AI returns a structured build plan; no files written.",
        },
        {
          id: "visual-edit",
          label: "Visual Edit",
          description: "Targeted edit on a selected element in Design View.",
        },
        {
          id: "chat",
          label: "Chat",
          description: "Plain Q&A — no tool calls, no file writes.",
        },
      ],
    });
  });

  // ─── GET /ai/auth-status ──
  app.get("/ai/auth-status", async (c) => {
    try {
      const engine = await getCopilotEngine();
      const status = await engine.getAuthStatus();
      return c.json({ data: status });
    } catch (err) {
      return c.json({ data: { authenticated: false }, error: err instanceof Error ? err.message : "Auth check failed" });
    }
  });
}
