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

type ActivityKind = "create" | "edit" | "read" | "command" | "search" | "tool";

function activityKind(name: string): ActivityKind {
  const n = name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  if (/create_file|write_file/.test(n)) return "create";
  if (/edit|write|patch|delete_file/.test(n)) return "edit";
  if (/read|open_file|view_file/.test(n)) return "read";
  if (/shell|bash|command|terminal|execute|run_test|run_build/.test(n)) return "command";
  if (/search|grep|find|list/.test(n)) return "search";
  return "tool";
}

function succeeded(activity: ToolActivity): boolean {
  return (activity.result ?? (activity.part.type === "tool_result" ? activity.part : undefined))?.data.success === true;
}

/** A short accessible label for each expandable activity. */
export function describeToolActivity(activity: ToolActivity): string {
  const { name, serverName } = activity.part.data;
  const kind = activityKind(name);
  const done = succeeded(activity);
  if (serverName) return serverName + " · " + name.replace(/_/g, " ");
  const labels: Record<ActivityKind, [string, string]> = {
    create: ["Create file", "Created file"],
    edit: ["Edit file", "Edited file"],
    read: ["Read file", "Read file"],
    command: ["Run command", "Ran command"],
    search: ["Search", "Searched"],
    tool: [name.replace(/_/g, " "), name.replace(/_/g, " ")],
  };
  return labels[kind][done ? 1 : 0];
}

/** Summarize consecutive actions, reserving past-tense claims for successes. */
export function summarizeToolActivities(activities: readonly ToolActivity[]): string {
  const counts = new Map<string, { kind: ActivityKind | "result" | "server"; count: number; done: boolean; server?: string }>();
  for (const activity of activities) {
    const server = activity.part.data.serverName;
    const kind = activity.part.type === "tool_result" ? "result" : server ? "server" : activityKind(activity.part.data.name);
    const key = kind === "server" ? kind + ":" + server : kind;
    const count = counts.get(key);
    if (count) { count.count++; count.done &&= succeeded(activity); }
    else counts.set(key, { kind, count: 1, done: succeeded(activity), server });
  }
  return [...counts.values()].map(({ kind, count, done, server }) => {
    const files = count + (count === 1 ? " file" : " files");
    const commands = count + (count === 1 ? " command" : " commands");
    if (kind === "create") return done ? "Created " + files : count + (count === 1 ? " file creation" : " file creations");
    if (kind === "edit") return done ? "Edited " + files : count + (count === 1 ? " file edit" : " file edits");
    if (kind === "read") return done ? "Read " + files : count + (count === 1 ? " file read" : " file reads");
    if (kind === "command") return done ? "Ran " + commands : commands;
    if (kind === "search") return done ? "Searched " + count + (count === 1 ? " time" : " times") : count + (count === 1 ? " search" : " searches");
    if (kind === "server") return "Used " + server + (count > 1 ? " (" + count + ")" : "");
    return count + (kind === "result" ? (count === 1 ? " result" : " results") : (count === 1 ? " tool action" : " tool actions"));
  }).map((label, index) => index ? label[0]!.toLowerCase() + label.slice(1) : label).join(", ");
}

/** Older histories have tool details but no ordered parts. Keep their available
 * information in the same disclosures without inventing missing results. */
export function legacyToolParts(calls: readonly {
  name: string; path?: string; arguments?: unknown; status?: "running" | "completed" | "failed";
  startedAt?: number; completedAt?: number; friendlyMessage?: string;
}[]): AgentTimelinePart[] {
  const parts: AgentTimelinePart[] = [];
  calls.forEach((call, index) => {
    const id = "legacy-" + index;
    const input = call.arguments && typeof call.arguments === "object" && !Array.isArray(call.arguments)
      ? call.arguments as Record<string, unknown> : undefined;
    const at = call.startedAt ?? index;
    const data = { name: call.name, toolCallId: id, path: call.path, input };
    parts.push({ seq: parts.length + 1, at, type: "tool_call", data });
    if (call.status && call.status !== "running") {
      parts.push({ seq: parts.length + 1, at: call.completedAt ?? at, type: "tool_result",
        data: { ...data, success: call.status === "completed", friendlyMessage: call.friendlyMessage } });
    }
  });
  return parts;
}
