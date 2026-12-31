"use client";

import { useMemo } from "react";
import { ChevronRight, FileCode2, Loader2, Search, Terminal, Wrench, XCircle } from "lucide-react";
import type { AgentTimelinePart, AgentApproval } from "@orbin/shared/types/agent-timeline";
import { ApprovalCard } from "./approval-card";
import { ChatMarkdown } from "./chat-message-helpers";

type ToolPart = Extract<AgentTimelinePart, { type: "tool_call" | "tool_result" }>;
type Activity = { part: ToolPart; result?: ToolPart };
type Item = { type: "tools"; seq: number; activities: Activity[] } | { type: "part"; part: Exclude<AgentTimelinePart, ToolPart> };

function isTool(p: AgentTimelinePart): p is ToolPart {
  return p.type === "tool_call" || p.type === "tool_result";
}

export function buildAgentTimelineView(parts: readonly AgentTimelinePart[]): Item[] {
  const items: Item[] = [];
  for (let i = 0; i < parts.length;) {
    const p = parts[i]!;
    if (!isTool(p)) { items.push({ type: "part", part: p }); i++; continue; }
    const seq = p.seq, run: ToolPart[] = [];
    while (i < parts.length && isTool(parts[i]!)) run.push(parts[i++] as ToolPart);
    const activities: Activity[] = [];
    for (const tool of run) {
      if (tool.type === "tool_result") {
        const id = tool.data.toolCallId;
        const matches = activities.filter(a => a.part.type === "tool_call" && !a.result &&
          (id ? a.part.data.toolCallId === id : !a.part.data.toolCallId && a.part.data.name === tool.data.name));
        if (matches.length === 1) { matches[0]!.result = tool; continue; }
      }
      activities.push({ part: tool });
    }
    items.push({ type: "tools", seq, activities });
  }
  return items;
}

function kind(name: string): "file" | "command" | "search" | "tool" {
  const n = name.toLowerCase();
  if (/file|patch|edit|write|read/.test(n)) return "file";
  if (/shell|bash|command|test|build|terminal|exec/.test(n)) return "command";
  if (/search|grep|find|list/.test(n)) return "search";
  return "tool";
}
function Icon({ name }: { name: string }) {
  const k = kind(name);
  const Component = k === "file" ? FileCode2 : k === "command" ? Terminal : k === "search" ? Search : Wrench;
  return <Component aria-hidden className="h-4 w-4 shrink-0" />;
}
const summaryClass = "flex cursor-pointer list-none items-center gap-2 py-1.5 text-xs text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden";
function ToolPreview({ label, value }: { label: string; value?: string }) {
  if (!value) return null;
  return <div className="space-y-1">
    <p className="text-[11px] font-medium">{label}</p>
    <pre className="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-2 text-xs text-foreground whitespace-pre-wrap break-words"><code>{value}</code></pre>
  </div>;
}
function ToolRow({ activity, streaming, onOpenFile }: { activity: Activity; streaming?: boolean; onOpenFile?: (path: string) => void }) {
  const { part, result } = activity;
  const outcome = result ?? (part.type === "tool_result" ? part : undefined);
  const failed = outcome?.data.success === false;
  const running = part.type === "tool_call" && !outcome && streaming;
  const path = part.data.path ?? outcome?.data.path;
  const safePath = path && !path.startsWith("/") && !path.split(/[\\/]/).includes("..") && !/^[a-z]:/i.test(path);
  return <details data-agent-part={part.type} className="group/tool">
    <summary className={summaryClass}>
      <Icon name={part.data.name} />
      <span className="min-w-0 truncate font-medium text-foreground/85">{part.data.name.replace(/_/g, " ")}</span>
      {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {failed && <XCircle className="h-3.5 w-3.5 text-red-500" />}
      <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0 transition-transform group-open/tool:rotate-90" />
    </summary>
    <div className="ml-2 space-y-1 border-l border-border pb-2 pl-3 text-xs text-muted-foreground">
      <p>{failed ? "Failed" : running ? "Running" : outcome ? "Result received" : "No result recorded"}</p>
      {path && (safePath && onOpenFile ? <button type="button" className="break-all text-left text-brand-500 hover:underline" onClick={() => onOpenFile(path)}>{path}</button> : <p className="break-all">{path}</p>)}
      {(outcome?.data.friendlyMessage ?? part.data.friendlyMessage) && <p>{outcome?.data.friendlyMessage ?? part.data.friendlyMessage}</p>}
      <ToolPreview label="Input" value={part.data.previewInput ?? outcome?.data.previewInput} />
      <ToolPreview label="Output" value={outcome?.data.previewOutput ?? part.data.previewOutput} />
      {(outcome?.data.linesAdded !== undefined || outcome?.data.linesRemoved !== undefined) &&
        <p><span className="text-green-600">+{outcome?.data.linesAdded ?? 0}</span> <span className="text-red-500">-{outcome?.data.linesRemoved ?? 0}</span></p>}
    </div>
  </details>;
}
function ToolGroup({ activities, streaming, onOpenFile }: { activities: Activity[]; streaming?: boolean; onOpenFile?: (path: string) => void }) {
  const rows = activities.map(a => <ToolRow key={a.part.seq} activity={a} streaming={streaming} onOpenFile={onOpenFile} />);
  if (rows.length === 1) return rows[0];
  const failed = activities.filter(a => (a.result ?? a.part).data.success === false).length;
  const first = activities[0]!.part.data.name;
  const sameKind = activities.every(a => kind(a.part.data.name) === kind(first));
  const label = sameKind && kind(first) === "command" ? activities.length + " commands" :
    sameKind && kind(first) === "file" ? activities.length + " file actions" :
      sameKind && kind(first) === "search" ? activities.length + " searches" : activities.length + " tool actions";
  return <details data-agent-group="tools" className="group/tools">
    <summary className={summaryClass}><Icon name={first} /><span>{label}</span>
      {failed > 0 && <span className="text-red-500">{failed} failed</span>}
      <ChevronRight className="ml-auto h-3.5 w-3.5 transition-transform group-open/tools:rotate-90" />
    </summary>
    <div className="ml-2 border-l border-border pl-3">{rows}</div>
  </details>;
}

/** Render the same ordered parts during streaming and after a history reload. */
export function AgentTimeline({ parts, approvals, projectId, onResume, streaming, onOpenFile }: {
  parts: AgentTimelinePart[]; approvals?: AgentApproval[]; projectId?: string | null;
  onResume?: (id: string) => void; streaming?: boolean; onOpenFile?: (path: string) => void;
}) {
  const items = useMemo(() => buildAgentTimelineView(parts), [parts]);
  return <div className="min-w-0 space-y-2 text-sm">
    {items.map(item => {
      if (item.type === "tools") return <ToolGroup key={item.seq} activities={item.activities} streaming={streaming} onOpenFile={onOpenFile} />;
      const p = item.part;
      if (p.type === "text") return <div key={p.seq} data-agent-part="text" data-agent-seq={p.seq}><ChatMarkdown text={p.data} /></div>;
      if (p.type === "approval_request") return projectId ? <ApprovalCard key={p.seq} projectId={projectId} approval={approvals?.find(a => a.id === p.data.id) ?? p.data} onResume={onResume} /> : null;
      if (p.type === "user_input_request") return <p key={p.seq} className="text-xs text-muted-foreground">Input requested - {p.data.prompt}</p>;
      return null;
    })}
  </div>;
}

export function legacyToolParts(calls: readonly { name: string; path?: string; status?: "running" | "completed" | "failed" }[]): AgentTimelinePart[] {
  const parts: AgentTimelinePart[] = [];
  calls.forEach((call, i) => {
    const data = { name: call.name, path: call.path, toolCallId: "legacy-" + i };
    parts.push({ seq: parts.length + 1, at: i, type: "tool_call", data });
    if (call.status && call.status !== "running") parts.push({ seq: parts.length + 1, at: i, type: "tool_result", data: { ...data, success: call.status === "completed" } });
  });
  return parts;
}
