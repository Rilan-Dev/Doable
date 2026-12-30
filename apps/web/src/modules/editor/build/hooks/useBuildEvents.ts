import { useEffect } from "react";

import { API_URL, getStoredTokens } from "@/lib/api-core";

import { useBuildStore } from "../store/build-store";

const RECONNECT_DELAY_MS = 1500;

/**
 * Subscribe to the per-project build-event stream.
 *
 * Implemented with fetch + ReadableStream instead of EventSource: an
 * EventSource cannot send an Authorization header, so the token-based
 * endpoint answered 401 and the Live Build panel sat on "disconnected"
 * forever. fetch lets us pass the same Bearer token apiFetch uses, and the
 * body is parsed with the same `data:` framing.
 */
export function useBuildEvents(projectId: string | null | undefined): void {
  useEffect(() => {
    if (!projectId) return;

    const store = useBuildStore.getState();
    store.reset(projectId);

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;

    const ingestLine = (raw: string) => {
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as {
          type?: string;
          data?: unknown;
          seq?: number;
          ts?: number;
        };
        if (typeof parsed.type !== "string") return;
        useBuildStore.getState().ingest({
          type: parsed.type,
          data: parsed.data,
          seq: typeof parsed.seq === "number" ? parsed.seq : 0,
          ts: typeof parsed.ts === "number" ? parsed.ts : Date.now(),
        });
      } catch {
        // ignore malformed payloads
      }
    };

    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, RECONNECT_DELAY_MS);
    };

    const connect = async () => {
      if (cancelled) return;
      const { accessToken } = getStoredTokens();
      controller = new AbortController();
      try {
        const res = await fetch(
          `${API_URL}/projects/${encodeURIComponent(projectId)}/build/stream?cursor=latest`,
          {
            headers: {
              Accept: "text/event-stream",
              ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
            },
            signal: controller.signal,
          },
        );
        if (!res.ok || !res.body) {
          useBuildStore.getState().setStatus("disconnected");
          scheduleReconnect();
          return;
        }
        useBuildStore.getState().setStatus("running");

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIdx: number;
          while ((newlineIdx = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, newlineIdx).replace(/\r$/, "");
            buffer = buffer.slice(newlineIdx + 1);
            if (line.startsWith("data:")) ingestLine(line.slice(5).trim());
          }
        }
        // Server closed the stream (keep-alive gap, redeploy) — reconnect.
        useBuildStore.getState().setStatus("disconnected");
        scheduleReconnect();
      } catch {
        if (cancelled) return;
        useBuildStore.getState().setStatus("disconnected");
        scheduleReconnect();
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      controller?.abort();
    };
  }, [projectId]);
}
