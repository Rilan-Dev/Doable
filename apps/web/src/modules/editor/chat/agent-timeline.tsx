"use client";

import { useMemo, useState } from "react";
import { Check, ChevronRight, Clipboard, FileCode2, Loader2, Plug, Search, Terminal, Wrench, XCircle } from "lucide-react";
import type { AgentTimelinePart, AgentApproval } from "@orbin/shared/types/agent-timeline";
import { apiFetch } from "@/lib/api";
import { useEditorStore } from "../hooks/use-editor-store";
import { renderMarkdown } from "./chat-message-helpers";
import { ApprovalCard } from "./approval-card";
import { UserInputCard } from "./user-input-card";
import { buildAgentTimelineView, summarizeToolActivities, type ToolActivity } from "./agent-timeline-view";

function ToolIcon({ name, server }: { name: string; server?: string }) {
  const n = name.toLowerCase();
  if (server || n.startsWith("mcp_")) return <Plug className="h-4 w-4" />;
  if (/shell|bash|command|build|test/.test(n)) return <Terminal className="h-4 w-4" />;
  if (/search|grep|find|list/.test(n)) return <Search className="h-4 w-4" />;
  if (/file|edit|write|create|patch/.test(n)) return <FileCode2 className="h-4 w-4" />;
  return <Wrench className="h-4 w-4" />;
}

function CodeBlock({ text, diff = false }: { text: string; diff?: boolean }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { setCopied(false); }
  }
  return <div className="relative min-w-0 rounded-md bg-muted/50">
    <button type="button" onClick={() => void copy()} aria-label={copied ? "Copied" : "Copy code"}
      className="absolute right-2 top-2 rounded border border-border bg-background p-1 text-muted-foreground hover:text-foreground">
      {copied ? <Check className="h-3.5 w-3.5" /> : <Clipboard className="h-3.5 w-3.5" />}
    </button>
    <pre className="max-h-72 overflow-auto whitespace-pre p-3 pr-10 text-xs leading-relaxed">
      {diff ? text.split("\n").map((line, i) => <span key={i} className={line.startsWith("+") ? "text-green-600 dark:text-green-400" : line.startsWith("-") ? "text-red-600 dark:text-red-400" : ""}>{line}{"\n"}</span>) : text}
    </pre>
  </div>;
}

function FileLink({ path, projectId, onOpen }: { path: string; projectId: string; onOpen?: (path: string) => void }) {
  const [error, setError] = useState(false);
  async function open() {
    if (onOpen) { onOpen(path); return; }
    try {
      const result = await apiFetch<{ data?: { content?: string } }>("/projects/" + projectId + "/files/" + encodeURIComponent(path));
      const store = useEditorStore.getState();
      const name = path.split("/").pop() ?? path;
      const ext = name.split(".").pop()?.toLowerCase() ?? "";
      const language = ({ ts: "typescript", tsx: "tsx", js: "javascript", jsx: "javascript", css: "css", json: "json", md: "markdown" } as Record<string, string>)[ext] ?? "plaintext";
      store.setActiveFile(path, result.data?.content ?? "");
      store.openTab({ path, name, language, isDirty: false });
      setError(false);
    } catch { setError(true); }
  }
  return <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
    <button type="button" onClick={() => void open()} className="break-all text-left text-brand-500 underline-offset-2 hover:underline focus-visible:underline">{path}</button>
    {error && <span role="status" className="text-red-500">Could not open file</span>}
  </span>;
}

function toolInputText(input: Record<string, unknown>): { text: string; diff: boolean } {
  const before = input.old_string ?? input.oldString;
  const after = input.new_string ?? input.newString;
  if (typeof before === "string" && typeof after === "string") {
    return { text: [...before.split("\n").map(s => "-" + s), ...after.split("\n").map(s => "+" + s)].join("\n"), diff: true };
  }
  return { text: JSON.stringify(input, null, 2), diff: false };
}

const disclosureClass = "min-w-0 text-xs text-muted-foreground";
const summaryClass = "flex min-w-0 cursor-pointer list-none items-center gap-2 rounded-sm py-1.5 hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden";

function ToolRow({ activity, projectId, streaming, onOpenFile }: {
  activity: ToolActivity; projectId?: string | null; streaming?: boolean; onOpenFile?: (path: string) => void;
}) {
  const { part, result, resultLater } = activity;
  const call = part.type === "tool_call";
  const outcome = call ? result : part;
  const failed = outcome?.data.success === false;
  const running = call && !outcome && !resultLater && streaming;
  const status = failed ? "Failed" : running ? "Running" : resultLater ? "Result below" : outcome
    ? outcome.data.success === true ? "Finished" : "Result received" : "No result recorded";
  const duration = result ? Math.max(0, result.at - part.at) : undefined;
  const input = part.data.input;
  const code = input ? toolInputText(input) : undefined;
  const output = outcome?.data.output;
  const pathValue = part.data.path ?? input?.path ?? input?.file_path ?? input?.filePath;
  const path = typeof pathValue === "string" ? pathValue : undefined;
  const safePath = path && !path.startsWith("/") && !path.split(/[\\/]/).includes("..") && !/^[a-z]:/i.test(path);
  return <details data-agent-part={part.type} data-agent-seq={part.seq} data-agent-result-seq={result?.seq} className={"group/tool " + disclosureClass}>
    <summary className={summaryClass}>
      <span className="shrink-0"><ToolIcon name={part.data.name} server={part.data.serverName} /></span>
      <span className="shrink-0 font-medium text-foreground/85">{!call && "Result · "}{part.data.name}</span>
      {path && <span className="min-w-0 truncate" title={path}>{path}</span>}
      {running && <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin" />}
      {failed && <XCircle aria-hidden className="h-3.5 w-3.5 shrink-0 text-red-500" />}
      {(running || failed || !outcome) && <span className={"shrink-0 " + (failed ? "text-red-500" : "")}>{status}</span>}
      <ChevronRight aria-hidden className="ml-auto h-3.5 w-3.5 shrink-0 transition-transform group-open/tool:rotate-90" />
    </summary>
    <div className="ml-2 space-y-2 border-l border-border pl-3 pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={failed ? "text-red-500" : ""}>{status}</span>
        {duration !== undefined && <span>{duration < 1000 ? duration + " ms" : (duration / 1000).toFixed(1) + " s"}</span>}
        {part.data.serverName && <span>MCP · {part.data.serverName}</span>}
        {path && (projectId && safePath ? <FileLink path={path} projectId={projectId} onOpen={onOpenFile} /> : <span className="break-all">{path}</span>)}
      </div>
      {outcome?.data.friendlyMessage && <p>{outcome.data.friendlyMessage}</p>}
      {code && <div className="space-y-1"><p>{code.diff ? "Changes" : "Input"}</p><CodeBlock text={code.text} diff={code.diff} /></div>}
      {output && <div className="space-y-1"><p>Output</p><CodeBlock text={output} /></div>}
    </div>
  </details>;
}

function ToolActivityGroup({ activities, projectId, streaming, onOpenFile }: {
  activities: ToolActivity[]; projectId?: string | null; streaming?: boolean; onOpenFile?: (path: string) => void;
}) {
  const rows = activities.map(activity => <ToolRow key={activity.part.seq} activity={activity} projectId={projectId} streaming={streaming} onOpenFile={onOpenFile} />);
  if (rows.length === 1) return rows[0];
  const failed = activities.filter(a => (a.result ?? (a.part.type === "tool_result" ? a.part : undefined))?.data.success === false).length;
  const running = streaming && activities.some(a => a.part.type === "tool_call" && !a.result && !a.resultLater);
  return <details className={"group/tools " + disclosureClass} data-agent-group="tools">
    <summary className={summaryClass}>
      <Wrench aria-hidden className="h-4 w-4 shrink-0" />
      <span className="min-w-0 truncate">{summarizeToolActivities(activities)}</span>
      {running && <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin" />}
      {failed > 0 && <span className="shrink-0 text-red-500">{failed} failed</span>}
      <ChevronRight aria-hidden className="ml-auto h-3.5 w-3.5 shrink-0 transition-transform group-open/tools:rotate-90" />
    </summary>
    <div className="ml-2 border-l border-border pl-3">{rows}</div>
  </details>;
}

/** Project the same ordered parts during streaming and after history reload. */
export function AgentTimeline({ parts, approvals, projectId, onResume, streaming, onOpenFile }: {
  parts: AgentTimelinePart[]; approvals?: AgentApproval[]; projectId?: string | null;
  onResume?: (id: string) => void; streaming?: boolean; onOpenFile?: (path: string) => void;
}) {
  const items = useMemo(() => buildAgentTimelineView(parts), [parts]);
  return <div className="min-w-0 space-y-2">
    {items.map(item => {
      if (item.kind === "activity") return <ToolActivityGroup key={item.seq} activities={item.activities} projectId={projectId} streaming={streaming} onOpenFile={onOpenFile} />;
      const part = item.part;
      if (part.type === "text") return <div key={part.seq} data-agent-part="text" data-agent-seq={part.seq} className="prose-editor text-sm leading-relaxed text-foreground"
        dangerouslySetInnerHTML={{ __html: renderMarkdown(part.data) }} />;
      if (part.type === "user_input_request") return projectId
        ? <UserInputCard key={part.seq} projectId={projectId} {...part.data} onAnswered={() => {}} />
        : <p key={part.seq} className="text-xs text-muted-foreground">Input requested · {part.data.prompt}</p>;
      if (part.type === "approval_request") {
        const approval = approvals?.find(a => a.id === part.data.id) ?? part.data;
        return projectId ? <ApprovalCard key={part.seq} projectId={projectId} approval={approval} onResume={onResume} /> : null;
      }
    })}
  </div>;
}
