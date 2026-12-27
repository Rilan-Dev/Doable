"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useEditorStore, type ChatMessage } from "./use-editor-store";
import { API_BASE } from "./use-chat-types";
import { isAgentTimelinePart, mergeAgentTimelinePart } from "@orbin/shared/agent-timeline-projection";

/**
 * Extracted lifecycle functions for the chat hook: collab listener,
 * history loading, stream polling, clearing, and dismiss callbacks.
 */
export function useChatLifecycle(opts: {
  projectId: string | null;
  collabSubscribe?: (handler: (msg: any) => void) => () => void;
  addMessage: (msg: ChatMessage) => void;
  prependMessages: (msgs: ChatMessage[]) => void;
  updateMessage: (id: string, content: string) => void;
  updateMessageFields: (id: string, fields: Partial<ChatMessage>) => void;
  clearMessages: () => void;
  ownMessageIds: React.MutableRefObject<Set<string>>;
  remoteStreamMap: React.MutableRefObject<Map<string, string>>;
  setSupabaseProvisionRequest: (r: any) => void;
  setPendingIntegrationRequest: (r: any) => void;
  sendMessage: (content: string) => void;
}) {
  const {
    projectId, collabSubscribe, addMessage, prependMessages, updateMessage,
    updateMessageFields, clearMessages, ownMessageIds, remoteStreamMap,
    setSupabaseProvisionRequest, setPendingIntegrationRequest, sendMessage,
  } = opts;

  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const hasMoreRef = useRef(false);
  const resumeController = useRef<AbortController | null>(null);

  useEffect(() => () => { resumeController.current?.abort(); }, [projectId]);

  // Replay public events only. If the transport buffer is gone, reload the
  // persisted history until the active lease ends. Neither path executes tools.
  const resumeStream = useCallback((projId: string, streamId: string, initialAssistantId: string | undefined, headers: Record<string, string>) => {
    resumeController.current?.abort();
    const controller = new AbortController();
    resumeController.current = controller;
    const { signal } = controller;
    const pause = () => new Promise<void>(resolve => setTimeout(resolve, 1500));
    const read = (url: string) => fetch(url, { headers, signal });
    let cursor = 0;
    let assistantId: string | undefined = initialAssistantId;
    const hydrate = async (streaming: boolean) => {
      const res = await read(API_BASE + "/projects/" + projId + "/chat/history?limit=50");
      if (!res.ok) return;
      const history = await res.json();
      const msg = Array.isArray(history.data) ? history.data.find((m: any) => m.id === assistantId) : undefined;
      if (!msg || signal.aborted) return;
      const fields: Partial<ChatMessage> = {
        content: msg.content ?? "", timeline: msg.timeline, approvals: msg.approvals,
        agentStatus: msg.agent_status, versionSha: msg.version_sha, isStreaming: streaming,
        hadToolCalls: msg.had_tool_calls || undefined, liveStatus: streaming ? "AI is still working..." : undefined,
      };
      if (useEditorStore.getState().messages.some(m => m.id === msg.id)) updateMessageFields(msg.id, fields);
      else addMessage({ id: msg.id, role: "assistant", timestamp: msg.created_at ?? new Date().toISOString(),
        content: "", ...fields });
    };
    void (async () => {
      useEditorStore.getState().setStreaming(true);
      while (!signal.aborted) {
        try {
          const status = await read(API_BASE + "/projects/" + projId + "/chat/status");
          if (!status.ok) break;
          const active = await status.json();
          if (!active.streaming || active.messageId !== streamId) {
            await hydrate(false);
            break;
          }
          assistantId = active.assistantMessageId ?? assistantId;
          if (!assistantId) { await pause(); continue; }
          await hydrate(true);
          const response = await read(API_BASE + "/projects/" + projId +
            "/chat/stream-resume?messageId=" + encodeURIComponent(streamId) + "&lastSeq=" + cursor);
          if (!response.ok || !response.body) { await pause(); continue; }
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (!signal.aborted) {
            const chunk = await reader.read();
            if (chunk.done) break;
            buffer += decoder.decode(chunk.value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              let event: any;
              try { event = JSON.parse(line.slice(6)); } catch { continue; }
              if (event.type === "timeline_part" && isAgentTimelinePart(event.data)) {
                const current = useEditorStore.getState().messages.find(m => m.id === assistantId)?.timeline ?? [];
                const timeline = mergeAgentTimelinePart(current, event.data);
                const content = timeline.flatMap(p => p.type === "text" ? [p.data] : []).join("");
                updateMessageFields(assistantId, { timeline, content, isStreaming: true });
              }
              if (Number.isSafeInteger(event.seq)) cursor = Math.max(cursor, event.seq);
            }
          }
        } catch {
          if (signal.aborted) break;
        }
        if (!signal.aborted) await pause();
      }
      if (resumeController.current === controller) {
        resumeController.current = null;
        useEditorStore.getState().setStreaming(false);
      }
    })();
  }, [addMessage, updateMessageFields]);

  // ─── Listen for WS collaboration events ─────────────────
  useEffect(() => {
    if (!collabSubscribe) return;

    const unsub = collabSubscribe((msg: any) => {
      switch (msg.type) {
        case "ai:message-sent": {
          const msgId = msg.messageId as string;
          if (ownMessageIds.current.has(msgId)) break;

          addMessage({
            id: `remote_user_${msgId}`,
            role: "user",
            content: msg.content ?? "",
            timestamp: new Date().toISOString(),
            senderName: msg.displayName,
            senderId: msg.userId,
          } as ChatMessage);

          const assistantId = `remote_ai_${msgId}`;
          remoteStreamMap.current.set(msgId, assistantId);
          addMessage({
            id: assistantId,
            role: "assistant",
            content: "",
            timestamp: new Date().toISOString(),
            isStreaming: true,
            liveStatus: "thinking",
          });
          break;
        }

        case "ai:stream-chunk": {
          const msgId = msg.messageId as string;
          if (ownMessageIds.current.has(msgId)) break;

          let assistantId = remoteStreamMap.current.get(msgId);
          if (!assistantId) {
            assistantId = `remote_ai_${msgId}`;
            remoteStreamMap.current.set(msgId, assistantId);
            addMessage({
              id: assistantId,
              role: "assistant",
              content: "",
              timestamp: new Date().toISOString(),
              isStreaming: true,
            });
          }

          const chunk = msg.chunk as string;
          if (msg.isThinking) {
            const current = useEditorStore.getState().messages.find(
              (m) => m.id === assistantId
            );
            const preview = (chunk || "").replace(/\s+/g, " ").trim();
            const statusText = preview.length <= 80
              ? preview
              : preview.slice(0, 77).replace(/\s+\S*$/, "") + "\u2026";
            updateMessageFields(assistantId!, {
              thinkingContent: (current?.thinkingContent ?? "") + chunk,
              liveStatus: statusText || "thinking",
            });
          } else {
            const current = useEditorStore.getState().messages.find(
              (m) => m.id === assistantId
            );
            updateMessage(assistantId!, (current?.content ?? "") + chunk);
          }
          break;
        }

        case "ai:stream-end": {
          const msgId = msg.messageId as string;
          if (ownMessageIds.current.has(msgId)) break;

          const assistantId = remoteStreamMap.current.get(msgId);
          if (assistantId) {
            updateMessageFields(assistantId, {
              isStreaming: false,
              liveStatus: undefined,
            });
            remoteStreamMap.current.delete(msgId);
          }
          break;
        }
      }
    });

    return unsub;
  }, [collabSubscribe, addMessage, updateMessage, updateMessageFields, ownMessageIds, remoteStreamMap]);

  const loadHistory = useCallback(async () => {
    if (!projectId) return;
    try {
      const { getStoredTokens } = await import("@/lib/api");
      const { accessToken } = getStoredTokens();
      const headers: Record<string, string> = accessToken
        ? { Authorization: `Bearer ${accessToken}` }
        : {};

      const [historyRes, statusRes] = await Promise.all([
        fetch(`${API_BASE}/projects/${projectId}/chat/history?limit=50`, { headers }),
        fetch(`${API_BASE}/projects/${projectId}/chat/status`, { headers }).catch(() => null),
      ]);
      if (!historyRes.ok) return;

      const data = await historyRes.json();
      const statusData = statusRes?.ok ? await statusRes.json() : null;
      const isActivelyStreaming = statusData?.streaming === true;

      const pageHasMore = data.hasMore === true;
      setHasMore(pageHasMore);
      hasMoreRef.current = pageHasMore;

      if (Array.isArray(data.data)) {
        clearMessages();
        for (const msg of data.data) {
          const toolCalls = msg.tool_calls ?? msg.toolCalls;
          const hadTools =
            msg.had_tool_calls ??
            msg.hadToolCalls ??
            (Array.isArray(toolCalls) && toolCalls.length > 0);

          const mapped: ChatMessage = {
            id: msg.id,
            role: msg.role,
            content: msg.content ?? "",
            timestamp: msg.created_at ?? msg.timestamp ?? new Date().toISOString(),
            senderName: msg.display_name ?? msg.senderName,
            senderId: msg.sent_by_user_id ?? msg.senderId,
            versionSha: msg.version_sha ?? msg.versionSha,
            hadToolCalls: hadTools || undefined,
            toolCallDetails: hadTools && Array.isArray(toolCalls) ? toolCalls : undefined,
            timeline: msg.timeline,
            agentStatus: msg.agent_status,
            approvals: msg.approvals,
          };
          addMessage(mapped);
        }

        if (isActivelyStreaming && typeof statusData?.messageId === "string") {
          const msgs = useEditorStore.getState().messages;
          const assistant = msgs.find(m => m.id === statusData.assistantMessageId);
          if (assistant) {
            updateMessageFields(assistant.id, {
              isStreaming: true,
              liveStatus: "AI is still working...",
            });
          }
          resumeStream(projectId, statusData.messageId, statusData.assistantMessageId ?? undefined, headers);
        }
      }
    } catch {
      // Silently fail on history load
    }
  }, [projectId, clearMessages, addMessage, updateMessageFields, resumeStream]);

  // Load older messages when user scrolls to top
  const loadMore = useCallback(async () => {
    if (!projectId || !hasMoreRef.current || loadingMore) return;
    setLoadingMore(true);
    try {
      const { getStoredTokens } = await import("@/lib/api");
      const { accessToken } = getStoredTokens();
      const headers: Record<string, string> = accessToken
        ? { Authorization: `Bearer ${accessToken}` }
        : {};

      const messages = useEditorStore.getState().messages;
      const oldestId = messages[0]?.id;
      if (!oldestId) { setLoadingMore(false); return; }

      const res = await fetch(
        `${API_BASE}/projects/${projectId}/chat/history?limit=50&before=${encodeURIComponent(oldestId)}`,
        { headers },
      );
      if (!res.ok) { setLoadingMore(false); return; }

      const data = await res.json();
      const pageHasMore = data.hasMore === true;
      setHasMore(pageHasMore);
      hasMoreRef.current = pageHasMore;

      if (Array.isArray(data.data) && data.data.length > 0) {
        const mapped: ChatMessage[] = data.data.map((msg: any) => {
          const toolCalls = msg.tool_calls ?? msg.toolCalls;
          const hadTools =
            msg.had_tool_calls ??
            msg.hadToolCalls ??
            (Array.isArray(toolCalls) && toolCalls.length > 0);
          return {
            id: msg.id,
            role: msg.role,
            content: msg.content ?? "",
            timestamp: msg.created_at ?? msg.timestamp ?? new Date().toISOString(),
            senderName: msg.display_name ?? msg.senderName,
            senderId: msg.sent_by_user_id ?? msg.senderId,
            versionSha: msg.version_sha ?? msg.versionSha,
            hadToolCalls: hadTools || undefined,
            toolCallDetails: hadTools && Array.isArray(toolCalls) ? toolCalls : undefined,
            timeline: msg.timeline,
            agentStatus: msg.agent_status,
            approvals: msg.approvals,
          };
        });
        prependMessages(mapped);
      }
    } catch {
      // Silently fail
    } finally {
      setLoadingMore(false);
    }
  }, [projectId, loadingMore, prependMessages]);

  const clearChat = useCallback(async () => {
    if (!projectId) return;
    try {
      const { getStoredTokens } = await import("@/lib/api");
      const { accessToken } = getStoredTokens();
      await fetch(`${API_BASE}/projects/${projectId}/chat`, {
        method: "DELETE",
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
    } catch { /* Silently fail */ }
    clearMessages();
  }, [projectId, clearMessages]);

  const dismissSupabaseProvision = useCallback(
    (andContinue?: boolean) => {
      setSupabaseProvisionRequest(null);
      if (andContinue) {
        setTimeout(() => {
          sendMessage(
            "The new Supabase project is ready and the credentials are connected. Please continue building now — use the Supabase env vars per this project's framework conventions (see your env-var rules above), and keep SUPABASE_SERVICE_ROLE_KEY server-side only.",
          );
        }, 100);
      }
    },
    [sendMessage, setSupabaseProvisionRequest],
  );

  const dismissIntegrationRequest = useCallback(
    (andContinue?: boolean) => {
      setPendingIntegrationRequest(null);
      if (andContinue) {
        setTimeout(() => {
          sendMessage(
            "The requested integration is now connected. Please continue and use its env vars and tools from the connected-integrations block.",
          );
        }, 100);
      }
    },
    [sendMessage, setPendingIntegrationRequest],
  );

  return { loadHistory, loadMore, hasMore, loadingMore, clearChat, dismissSupabaseProvision, dismissIntegrationRequest };
}
