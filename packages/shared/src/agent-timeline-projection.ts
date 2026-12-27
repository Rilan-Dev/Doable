import type { AgentTimelinePart } from "./types/agent-timeline.js";

const end = (part: AgentTimelinePart) => part.type === "text" ? (part.endSeq ?? part.seq) : part.seq;

/** Validate the public wire envelope before adding it to a conversation. */
export function isAgentTimelinePart(value: unknown): value is AgentTimelinePart {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  if (!Number.isSafeInteger(p.seq) || (p.seq as number) < 1 || !Number.isFinite(p.at)) return false;
  if (p.type === "text") {
    return typeof p.data === "string" && (p.endSeq === undefined ||
      (Number.isSafeInteger(p.endSeq) && (p.endSeq as number) >= (p.seq as number)));
  }
  if (!p.data || typeof p.data !== "object") return false;
  const data = p.data as Record<string, unknown>;
  if (p.type === "tool_call" || p.type === "tool_result") return typeof data.name === "string";
  if (p.type === "user_input_request") return typeof data.requestId === "string" && typeof data.prompt === "string";
  return p.type === "approval_request" && typeof data.id === "string" && typeof data.toolName === "string";
}

/** Insert a part by sequence, ignoring replays and joining adjacent text. */
export function mergeAgentTimelinePart(parts: readonly AgentTimelinePart[], incoming: AgentTimelinePart): AgentTimelinePart[] {
  const first = incoming.seq, last = end(incoming);
  const retained: AgentTimelinePart[] = [];
  for (const part of parts) {
    if (end(part) < first || part.seq > last) {
      retained.push(part);
    } else if (part.seq <= first && end(part) >= last) {
      return [...parts];
    } else if (first <= part.seq && last >= end(part)) {
      // A persisted text batch can replace its already received prefix.
      if (incoming.type !== "text" || part.type !== "text") return [...parts];
    } else {
      // Overlapping ranges cannot be safely spliced without character offsets.
      return [...parts];
    }
  }
  retained.push({ ...incoming });
  retained.sort((a, b) => a.seq - b.seq);
  const result: AgentTimelinePart[] = [];
  for (const part of retained) {
    const previous = result[result.length - 1];
    if (previous?.type === "text" && part.type === "text" && end(previous) + 1 === part.seq) {
      result[result.length - 1] = { ...previous, data: previous.data + part.data, endSeq: end(part) };
    } else result.push(part);
  }
  return result;
}
