import type { AgentTimelinePart } from "@orbin/shared/types/agent-timeline";

type ToolPart = Extract<AgentTimelinePart, { type: "tool_call" | "tool_result" }>;
type NonToolPart = Exclude<AgentTimelinePart, ToolPart>;

export interface ToolActivity {
  part: ToolPart;
  result?: ToolPart;
  resultLater?: boolean;
}

export type TimelineItem =
  | { kind: "part"; part: NonToolPart }
  | { kind: "activity"; seq: number; activities: ToolActivity[] };

function isTool(part: AgentTimelinePart): part is ToolPart {
  return part.type === "tool_call" || part.type === "tool_result";
}

/** Build a display view without changing the persisted event order. Results in a
 * contiguous activity run belong to their calls. Results after a text or
 * approval boundary stay at their recorded position. */
export function buildAgentTimelineView(parts: readonly AgentTimelinePart[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const resultSeq = new Map<string, number>();
  for (const part of parts) {
    if (part.type === "tool_result" && part.data.toolCallId && !resultSeq.has(part.data.toolCallId)) {
      resultSeq.set(part.data.toolCallId, part.seq);
    }
  }

  for (let i = 0; i < parts.length;) {
    const part = parts[i]!;
    if (!isTool(part)) {
      if (part.type === "text") {
        let combined = part;
        while (i + 1 < parts.length) {
          const next = parts[i + 1]!;
          if (next.type !== "text" || (combined.endSeq ?? combined.seq) + 1 !== next.seq) break;
          combined = { ...combined, data: combined.data + next.data, endSeq: next.endSeq ?? next.seq };
          i++;
        }
        items.push({ kind: "part", part: combined });
      } else items.push({ kind: "part", part });
      i++;
      continue;
    }

    const activities: ToolActivity[] = [];
    const pending = new Map<string, ToolActivity>();
    while (i < parts.length && isTool(parts[i]!)) {
      const tool = parts[i] as ToolPart;
      const id = tool.data.toolCallId;
      const call = id ? pending.get(id) : undefined;
      if (tool.type === "tool_result" && call) {
        call.result = tool;
        pending.delete(id!);
      } else {
        const activity: ToolActivity = { part: tool };
        if (tool.type === "tool_call" && id) {
          activity.resultLater = (resultSeq.get(id) ?? 0) > tool.seq;
          pending.set(id, activity);
        }
        activities.push(activity);
      }
      i++;
    }
    for (const activity of activities) {
      if (activity.result) activity.resultLater = false;
    }
    items.push({ kind: "activity", seq: part.seq, activities });
  }
  return items;
}

function activityKind(name: string): string {
  const n = name.toLowerCase();
  if (/edit|write|patch|create_file|delete_file/.test(n)) return "file change";
  if (/read|open_file|view_file/.test(n)) return "file read";
  if (/shell|bash|command|terminal|execute|run_test|run_build/.test(n)) return "command";
  if (/search|grep|find|list/.test(n)) return "search";
  return "tool action";
}

/** Summarize a run without claiming that an attempted change succeeded. */
export function summarizeToolActivities(activities: readonly ToolActivity[]): string {
  const counts = new Map<string, number>();
  for (const activity of activities) {
    const kind = activity.part.type === "tool_result" ? "result" : activityKind(activity.part.data.name);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].map(([kind, count]) => `${count} ${kind}${count === 1 ? "" : kind === "search" ? "es" : "s"}`).join(" · ");
}
