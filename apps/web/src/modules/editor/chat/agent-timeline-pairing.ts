/** Pure timeline pairing logic (no React) so it can be unit-tested in Node. */
import type { AgentTimelinePart } from "@orbin/shared/types/agent-timeline";
import type { AgentToolDetail } from "@orbin/shared/types/tool-detail";
import { buildToolDetail } from "@orbin/shared/types/tool-detail";

export type ToolPart = Extract<AgentTimelinePart, { type: "tool_call" | "tool_result" }>;
export type Activity = { part: ToolPart; result?: ToolPart };
export type Item = { type: "tools"; seq: number; activities: Activity[] } | { type: "part"; part: Exclude<AgentTimelinePart, ToolPart> };

function isTool(p: AgentTimelinePart): p is ToolPart {
  return p.type === "tool_call" || p.type === "tool_result";
}

/**
 * Group timeline parts into text blocks and tool runs, pairing every tool
 * result with its call. Pairing is by toolCallId first, then by name (the
 * earliest call of that name without a result, or the most recent one), so a
 * result never shows up as a second orphan row for the same call.
 */
export function buildAgentTimelineView(input: readonly AgentTimelinePart[]): Item[] {
  const items: Item[] = [];
  const byId = new Map<string, Activity>();
  const byName = new Map<string, Activity[]>();
  // Empty text separators only split one tool run into several, which made a
  // finished answer show a stack of summary lines instead of one per segment.
  const parts = input.filter(p => p.type !== "text" || p.data.trim().length > 0);
  for (let i = 0; i < parts.length;) {
    const p = parts[i]!;
    if (!isTool(p)) { items.push({ type: "part", part: p }); i++; continue; }
    const seq = p.seq, run: ToolPart[] = [];
    while (i < parts.length && isTool(parts[i]!)) run.push(parts[i++] as ToolPart);
    const activities: Activity[] = [];
    for (const tool of run) {
      if (tool.type === "tool_call") {
        const activity: Activity = { part: tool };
        activities.push(activity);
        if (tool.data.toolCallId) byId.set(tool.data.toolCallId, activity);
        const queue = byName.get(tool.data.name) ?? [];
        queue.push(activity);
        byName.set(tool.data.name, queue);
        continue;
      }
      const id = tool.data.toolCallId;
      let target = id ? byId.get(id) : undefined;
      if (!target) {
        const queue = byName.get(tool.data.name);
        target = queue?.find(a => !a.result) ?? queue?.[queue.length - 1];
      }
      if (!target) { activities.push({ part: tool }); continue; }
      if (!target.result) target.result = tool;
      else if (!target.result.data.detail && tool.data.detail) target.result = tool;
    }
    // Every result in this run belonged to a call rendered in an earlier run:
    // there is nothing new to show for it here.
    if (activities.length) items.push({ type: "tools", seq, activities });
  }
  // Belt and braces: adjacent tool runs (e.g. separated by a skipped part)
  // render as one dropdown, one line per answer segment.
  const merged: Item[] = [];
  for (const item of items) {
    const last = merged[merged.length - 1];
    if (item.type === "tools" && last?.type === "tools") last.activities.push(...item.activities);
    else merged.push(item);
  }
  return merged;
}

/** Details recorded on `ai_messages.tool_calls` for one call (history reload). */
export type RecordedToolCall = {
  name?: string; toolCallId?: string; arguments?: Record<string, unknown>;
  result?: { success?: boolean; error?: string; output?: string; durationMs?: number; detail?: AgentToolDetail };
};

/**
 * Older messages were stored before tool details existed. Fill in what the
 * persisted `tool_calls` entries know (arguments, real error, output) so those
 * chats render the same rich cards as new ones.
 */
export function enrichTimelineParts(parts: AgentTimelinePart[] | undefined, calls: RecordedToolCall[] | undefined): AgentTimelinePart[] | undefined {
  if (!parts?.length || !calls?.length) return parts;
  const byId = new Map(calls.filter(c => c.toolCallId).map(c => [c.toolCallId!, c]));
  const byName = new Map<string, RecordedToolCall[]>();
  for (const c of calls) { const q = byName.get(c.name ?? "") ?? []; q.push(c); byName.set(c.name ?? "", q); }
  const used = new Set<RecordedToolCall>();
  const find = (p: ToolPart): RecordedToolCall | undefined => {
    const byIdMatch = p.data.toolCallId ? byId.get(p.data.toolCallId) : undefined;
    if (byIdMatch) return byIdMatch;
    return byName.get(p.data.name)?.find(c => !used.has(c));
  };
  return parts.map(p => {
    if (!isTool(p) || p.type !== "tool_call" || (p.data.detail && p.data.success !== undefined)) return p;
    const call = find(p);
    if (!call) return p;
    used.add(call);
    const detail = call.result?.detail ?? buildToolDetail(p.data.name, call.arguments, call.result?.output, {
      error: call.result?.error, durationMs: call.result?.durationMs,
    });
    return { ...p, data: { ...p.data, detail, ...(call.result?.error ? { error: call.result.error } : {}) } };
  });
}

export function tryParse(s: string | undefined): Record<string, unknown> | undefined {
  if (!s) return undefined;
  try { const v = JSON.parse(s); return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined; } catch { return undefined; }
}

export /** The display detail for an activity: the result's detail wins; the call's is next; otherwise derive. */
function activityDetail(a: Activity): AgentToolDetail | undefined {
  const { part, result } = a;
  const outcome = result ?? (part.type === "tool_result" ? part : undefined);
  const call = part.type === "tool_call" ? part : undefined;
  if (outcome?.data.detail) return outcome.data.detail;
  if (call?.data.detail) {
    if (!outcome) return call.data.detail;
    return {
      ...call.data.detail,
      ...(outcome.data.error ? { error: outcome.data.error } : {}),
      ...(outcome.data.durationMs !== undefined ? { durationMs: outcome.data.durationMs } : {}),
    };
  }
  return buildToolDetail(part.data.name, tryParse(call?.data.previewInput), outcome?.data.previewOutput, {
    error: outcome?.data.error, durationMs: outcome?.data.durationMs,
  });
}
