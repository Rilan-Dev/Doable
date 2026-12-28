/**
 * processEvent callback factory and helpers for routing SDK events to SSE.
 */
import type { SSEStreamingApi } from "hono/streaming";
import type { ChatStreamState } from "./types.js";
import { sql } from "../../db/index.js";
import { isMessageEncryptionEnabled } from "@orbin/db";
import {
  friendlyToolMessage,
  sanitizeText,
} from "../../ai/tool-messages.js";
import { parsePlanSteps } from "../../ai/plan-parser.js";
import { mapEventToSSE, ChannelTokenRouter } from "../../ai/sse-mapper.js";
import { popArtifacts } from "./artifact-stash.js";
import { broadcastToRoom } from "../../ai/yjs-bridge.js";
import { recordToolEventForTrace } from "./tool-event-bookkeeping.js";

/** Create the processEvent callback for SDK sendMessage. */
export function createProcessEvent(
  stream: SSEStreamingApi,
  state: ChatStreamState,
  channelRouter: ChannelTokenRouter,
  projectId: string,
  userId: string,
  messageId: string,
  mode: string,
  recordAssistantToolCall: (name?: string, args?: unknown) => void,
  respondToExitPlanMode: (sessionId: string, requestId: string, action: string) => void,
  sessionIdGetter: () => string | undefined,
) {
  let firstEventReceived = false;

  return (event: import("@github/copilot-sdk").SessionEvent) => {
    if (!firstEventReceived) {
      firstEventReceived = true;
      stream.writeSSE({
        data: JSON.stringify({ type: "status", data: { phase: "thinking", message: mode === "plan" ? "AI is analyzing the project..." : "AI is writing code..." } }),
      }).catch(() => {});
    }

    const evtType = (event as Record<string, unknown>).type as string;
    const evtData = (event as Record<string, unknown>).data as Record<string, unknown> | undefined;
    state.lastRealEventAt = Date.now();

    if (state.usageCollector) state.usageCollector.onUsageEvent(event);
    state.traceCollector?.onSdkEvent(event as Record<string, unknown>);

    if (evtType === "session.error" || evtType === "session.idle" || evtType === "done") {
      console.log(`[Chat][${projectId.slice(0, 8)}] terminal: ${evtType}`, evtData ? JSON.stringify(evtData).slice(0, 300) : "");
    } else if (evtType === "assistant.message_delta" || evtType === "assistant.streaming_delta") {
      const deltaMessageId = evtData?.messageId as string | undefined;
      if (deltaMessageId && deltaMessageId !== state.lastCapturedMsgId) {
        console.log(`[Chat][${projectId.slice(0, 8)}] first delta for msg ${deltaMessageId?.slice(0, 8)}`);
      }
    } else if (evtType.startsWith("tool.") || evtType === "tool_call") {
      console.log(`[Chat][${projectId.slice(0, 8)}] ${evtType}: ${(evtData?.toolName ?? evtData?.name ?? "").toString().slice(0, 50)}`);
    }

    // Tool call bookkeeping (shared with stream-recovery auto-continue —
    // see tool-event-bookkeeping.ts. BUG-TRACE-001: keep these two paths
    // identical so auto-continue tool events still increment the trace
    // counter.)
    const toolEvt = recordToolEventForTrace(state, event as Record<string, unknown>, recordAssistantToolCall);
    if (toolEvt.duplicate) return;
    if (toolEvt.handled && toolEvt.phase === "start" && toolEvt.toolName) {
      state.pendingToolNames.push(toolEvt.toolName);
      state.lastToolName = toolEvt.toolName;
      state.friendlyLastTool = friendlyToolMessage(toolEvt.toolName, toolEvt.toolArgs ?? {}) ?? toolEvt.toolName;
    }

    // Track raw SDK lengths before channel parsing so final messages can
    // supply missing deltas without re-emitting private reasoning.
    if (evtType === "assistant.message_delta" || evtType === "assistant.streaming_delta") {
      const deltaMessageId = evtData?.messageId as string | undefined;
      if (deltaMessageId && deltaMessageId !== state.lastCapturedMsgId) {
        if (state.lastCapturedMsgId) {
          if (state.assistantContent) {
            const sep = "\n\n";
            state.assistantContent += sep;
            stream.writeSSE({ data: JSON.stringify({ type: "text_delta", data: sep }) }).catch(() => {});
            broadcastToRoom(projectId, { type: "ai:stream-chunk", chunk: sep, messageId, isThinking: false }, userId).catch(() => {});
          }
          state.currentMessageDeltaLength = 0;
        }
        state.lastCapturedMsgId = deltaMessageId;
      }
      const delta = evtData?.deltaContent ?? evtData?.content ?? evtData?.delta;
      if (typeof delta === "string") state.currentMessageDeltaLength += delta.length;
    }

    if (evtType === "assistant.message") {
      handleAssistantMessageCatchUp(stream, state, channelRouter, projectId, userId, messageId, evtData);
    }

    // Map SDK event → SSE and route to client
    // For session.error, defer the error instead of sending it immediately.
    // Auto-continue may recover from timeouts — the deferred error is emitted
    // later only if recovery fails (see send-handler.ts).
    // EXCEPTION: Rate limit errors are sent immediately — they are not
    // transient and the user needs to know why generation stopped.
    const sseData = mapEventToSSE(event);
    if (sseData) {
      // Some SDK completion events carry only the call ID. Resolve it before
      // falling back to a name queue, which is unsafe for concurrent calls.
      if (sseData.type === "tool_result" && toolEvt.toolName && sseData.data && typeof sseData.data === "object") {
        const result = sseData.data as Record<string, unknown>;
        if (!result.name) result.name = toolEvt.toolName;
      }
      if (evtType === "session.error" && sseData.type === "error") {
        const errMsg = typeof sseData.data === "string" ? sseData.data : "Unknown error";
        const isRateLimit = errMsg.toLowerCase().includes("rate limit") || errMsg.includes("429") || errMsg.toLowerCase().includes("quota");
        if (isRateLimit) {
          // Rate limit errors are non-recoverable — surface immediately
          routeSseEvent(stream, state, channelRouter, sseData, evtData, projectId, userId, messageId);
        } else {
          state.deferredError = errMsg;
          // Send a status event so the frontend knows something happened
          stream.writeSSE({
            data: JSON.stringify({ type: "status", data: { phase: "retrying", message: "AI paused — checking if more work is needed\u2026" } }),
          }).catch(() => {});
        }
      } else {
        routeSseEvent(stream, state, channelRouter, sseData, evtData, projectId, userId, messageId);
      }
    }

    // SDK native plan mode: exit_plan_mode.requested
    if (evtType === "exit_plan_mode.requested" && evtData) {
      handleExitPlanMode(stream, evtData, projectId, respondToExitPlanMode, sessionIdGetter);
    }

    // Terminal events — clear tool display state
    if (evtType === "session.idle" || evtType === "session.error" || evtType === "done") {
      state.lastToolName = undefined;
      state.friendlyLastTool = undefined;
    }
  };
}

function handleAssistantMessageCatchUp(
  stream: SSEStreamingApi, state: ChatStreamState, channelRouter: ChannelTokenRouter,
  projectId: string, userId: string, messageId: string,
  evtData: Record<string, unknown> | undefined,
) {
  const msgId = evtData?.messageId as string | undefined;
  const content = typeof evtData?.content === "string" ? evtData.content : "";
  if (msgId && state.lastCapturedMsgId && msgId !== state.lastCapturedMsgId) {
    state.currentMessageDeltaLength = 0;
    if (content && state.assistantContent) {
      state.assistantContent += "\n\n";
      stream.writeSSE({ data: JSON.stringify({ type: "text_delta", data: "\n\n" }) }).catch(() => {});
    }
  }
  if (msgId) state.lastCapturedMsgId = msgId;
  const missing = content.slice(state.currentMessageDeltaLength);
  state.currentMessageDeltaLength = Math.max(state.currentMessageDeltaLength, content.length);
  if (missing) routeSseEvent(stream, state, channelRouter, { type: "text_delta", data: missing },
    evtData, projectId, userId, messageId);
}

function routeSseEvent(
  stream: SSEStreamingApi, state: ChatStreamState, channelRouter: ChannelTokenRouter,
  sseData: { type: string; data: unknown }, evtData: Record<string, unknown> | undefined,
  projectId: string, userId: string, messageId: string,
) {
  state.lastRealEventAt = Date.now();


  if (sseData.type === "tool_result") {
    state.hadToolCalls = true;
    // Flip had_tool_calls in the DB as soon as the first tool result lands
    // (only once, not per result) so /chat/history shows "AI took actions"
    // even on a server crash before finalSave runs. Skip when app-layer
    // encryption is on for content/thinking; had_tool_calls is plain.
    if (state.assistantMessageId && state.lastThinkingFlushLen === 0 && state.lastFlushLen === 0) {
      sql`UPDATE ai_messages SET had_tool_calls = true WHERE id = ${state.assistantMessageId} AND had_tool_calls = false`.catch(() => {});
    }
    const resultData = sseData.data as Record<string, unknown>;
    if (!resultData?.name) {
      const tcId = evtData?.toolCallId as string | undefined;
      const mappedName = tcId ? state.toolCallIdMap.get(tcId) : undefined;
      if (mappedName) {
        resultData.name = mappedName;
        state.toolCallIdMap.delete(tcId!);
        const idx = state.pendingToolNames.indexOf(mappedName);
        if (idx !== -1) state.pendingToolNames.splice(idx, 1);
      } else if (state.pendingToolNames.length > 0) {
        resultData.name = state.pendingToolNames.shift();
      }
    }
    // Merge any artifacts stashed by tool-callbacks.onToolEnd. CF Tunnel can
    // drop the dedicated `artifact` / `mcp_ui_resource` SSE events, so the
    // canonical (always-delivered) tool_result is the most reliable carrier.
    const resolvedName = resultData?.name as string | undefined;
    if (resolvedName) {
      let arts = state.pendingArtifacts.get(resolvedName);
      if (!arts || arts.length === 0) {
        // Fallback to process-global stash (SDK caches toolProgress
        // callbacks across requests so per-state map may be empty).
        arts = popArtifacts(resolvedName);
      } else {
        state.pendingArtifacts.delete(resolvedName);
      }
      if (process.env.MCP_DEBUG) console.log(`[event-processor] tool_result merge name=${resolvedName} hasArts=${!!arts} count=${arts?.length ?? 0}`);
      if (arts && arts.length > 0) {
        (resultData as Record<string, unknown>).artifacts = arts;
      }
    }
    state.lastToolName = undefined;
    state.friendlyLastTool = undefined;
  }

  if (sseData.type === "text_delta") {
    const rawDelta = typeof sseData.data === "string" ? sseData.data : "";
    for (const chunk of channelRouter.process(rawDelta)) {
      if (!chunk.content) continue;
      if (chunk.type === "text") {
        const visible = sanitizeText(chunk.content);
        if (!visible) continue;
        state.assistantContent += visible;
        if (state.assistantMessageId && state.assistantContent.length - state.lastFlushLen > 500 &&
          !isMessageEncryptionEnabled()) {
          state.lastFlushLen = state.assistantContent.length;
          sql`UPDATE ai_messages SET content = ${state.assistantContent} WHERE id = ${state.assistantMessageId}`.catch(() => {});
        }
        broadcastToRoom(projectId, { type: "ai:stream-chunk", chunk: visible, messageId, isThinking: false }, userId).catch(() => {});
        state.traceCollector?.onTextDelta(visible);
        stream.writeSSE({ data: JSON.stringify({ type: "text_delta", data: visible }) }).catch(() => {});
        state.lastSseEmitAt = Date.now();
        state.sseFrameCount++;
      } else if (chunk.type === "tool") {
        // Text resembling a tool call is not an executed tool event.
        state.sawToolDelta = true;
      }
    }
  } else if (sseData.type === "thinking") {
    // Provider reasoning is private and is never sent to the browser.
    return;
  } else {
    state.traceCollector?.onSseEmit(sseData.type, sseData.data);
    if (sseData.type === "tool_call" || sseData.type === "tool_result") {
      broadcastToRoom(projectId, { type: "ai:tool-event", messageId, event: sseData.type, data: (sseData.data ?? {}) as Record<string, unknown> }, userId).catch(() => {});
    }
    if (sseData.type === "status" || sseData.type === "auto_fix_complete") {
      broadcastToRoom(projectId, { type: "ai:status", messageId, data: sseData.data }, userId).catch(() => {});
    }
    if (sseData.type === "error") {
      broadcastToRoom(projectId, { type: "ai:error", messageId, error: sseData.data }, userId).catch(() => {});
    }
    stream.writeSSE({ data: JSON.stringify(sseData) }).catch(() => {});
    state.lastSseEmitAt = Date.now();
    state.sseFrameCount++;
  }
}

function handleExitPlanMode(
  stream: SSEStreamingApi,
  evtData: Record<string, unknown>,
  projectId: string,
  respondToExitPlanMode: (sessionId: string, requestId: string, action: string) => void,
  sessionIdGetter: () => string | undefined,
) {
  const requestId = evtData.requestId as string;
  const planContent = evtData.planContent as string;
  const summary = evtData.summary as string;
  const actions = evtData.actions as string[] | undefined;
  const recommendedAction = evtData.recommendedAction as string | undefined;
  console.log(`[Chat] exit_plan_mode.requested: summary="${summary?.slice(0, 100)}", actions=${JSON.stringify(actions)}, recommended=${recommendedAction}`);

  stream.writeSSE({ data: JSON.stringify({
    type: "plan",
    data: {
      plan: {
        id: requestId,
        projectId,
        summary: summary ?? "",
        complexity: "moderate",
        planContent: planContent ?? "",
        status: "draft",
        createdAt: new Date().toISOString(),
        steps: parsePlanSteps(planContent),
      },
    },
  }) }).catch(() => {});

  const sid = sessionIdGetter();
  if (sid) {
    respondToExitPlanMode(sid, requestId, recommendedAction ?? "approve");
  }
}
