/**
 * Per-call bookkeeping for tool invocations, keyed by toolCallId.
 *
 * Two pieces of information are only available *before* a tool completes:
 *  - the call arguments (the completion event does not repeat them), and
 *  - details the handler computes while running — most notably the previous
 *    contents of an edited file, needed to render a diff.
 *
 * Start events and handlers stash them here; the SSE mapper picks them up when
 * the matching `tool.execution_complete` event arrives. Entries are removed on
 * read and pruned when stale, so the map stays bounded.
 */
import type { AgentToolDetail } from "@orbin/shared/types/tool-detail";

export interface StashedToolCall {
  args?: Record<string, unknown>;
  detail?: AgentToolDetail;
  startedAt?: number;
}

const MAX_ENTRIES = 500;
const MAX_AGE_MS = 30 * 60_000;
const entries = new Map<string, StashedToolCall & { at: number }>();

function prune(): void {
  const now = Date.now();
  for (const [key, value] of entries) {
    if (now - value.at > MAX_AGE_MS) entries.delete(key);
  }
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

export function rememberToolStart(toolCallId: string | undefined, args: Record<string, unknown> | undefined, at = Date.now()): void {
  if (!toolCallId) return;
  prune();
  const existing = entries.get(toolCallId);
  entries.set(toolCallId, { ...(existing ?? {}), args: args ?? existing?.args, startedAt: existing?.startedAt ?? at, at: Date.now() });
}

export function stashToolDetail(toolCallId: string | undefined, detail: AgentToolDetail | undefined): void {
  if (!toolCallId || !detail) return;
  prune();
  const existing = entries.get(toolCallId);
  entries.set(toolCallId, { ...(existing ?? {}), detail, at: Date.now() });
}

export function peekToolStart(toolCallId: string | undefined): number | undefined {
  return toolCallId ? entries.get(toolCallId)?.startedAt : undefined;
}

/** Remove and return everything stashed for a tool call, if any. */
export function takeToolCall(toolCallId: string | undefined): (StashedToolCall & { at: number }) | undefined {
  if (!toolCallId) return undefined;
  const entry = entries.get(toolCallId);
  if (!entry) return undefined;
  entries.delete(toolCallId);
  return entry;
}

/** Test helper: forget every stashed call. */
export function clearToolDetailStash(): void {
  entries.clear();
}
