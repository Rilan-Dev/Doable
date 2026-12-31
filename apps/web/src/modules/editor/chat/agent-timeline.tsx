"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  Bot, Check, ChevronRight, CircleAlert, Copy, FileCode2, FileDiff, FilePlus2, FileX2,
  FolderTree, Globe, ListChecks, Loader2, Rocket, Search, Terminal, Wrench, XCircle,
} from "lucide-react";
import type { AgentTimelinePart, AgentApproval } from "@orbin/shared/types/agent-timeline";
import type { AgentToolDetail, AgentToolDiff, AgentToolKind } from "@orbin/shared/types/tool-detail";
import { buildToolDetail } from "@orbin/shared/types/tool-detail";
import { ApprovalCard } from "./approval-card";
import { ChatMarkdown } from "./chat-message-helpers";

import { buildAgentTimelineView, enrichTimelineParts, activityDetail, type ToolPart, type Activity, type Item, type RecordedToolCall } from "./agent-timeline-pairing";
export { buildAgentTimelineView, enrichTimelineParts } from "./agent-timeline-pairing";

function Icon({ kind }: { kind: AgentToolKind | undefined }) {
  const Component = kind === "read" ? FileCode2
    : kind === "edit" ? FileDiff
    : kind === "create" ? FilePlus2
    : kind === "delete" ? FileX2
    : kind === "run" ? Terminal
    : kind === "search" ? Search
    : kind === "list" ? FolderTree
    : kind === "fetch" ? Globe
    : kind === "task" ? Bot
    : kind === "plan" ? ListChecks
    : kind === "deploy" ? Rocket
    : Wrench;
  return <Component aria-hidden className="h-4 w-4 shrink-0" />;
}

export function formatDuration(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms)) return undefined;
  return ms < 1000 ? `${Math.round(ms)}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

const summaryClass = "flex cursor-pointer list-none items-center gap-2 py-1.5 text-xs text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden";

function CopyButton({ text, title = "Copy" }: { text: string; title?: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" title={title} aria-label={title}
    className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/tool:opacity-100"
    onClick={(e) => { e.preventDefault(); void navigator.clipboard?.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
    {copied ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3" />}
  </button>;
}

function FileLink({ path, onOpenFile, mono = true }: { path: string; onOpenFile?: (path: string) => void; mono?: boolean }) {
  const safe = path && !path.startsWith("/") && !path.split(/[\\/]/).includes("..") && !/^[a-z]:/i.test(path);
  const cls = `min-w-0 truncate text-left ${mono ? "font-mono text-[11px]" : ""}`;
  if (safe && onOpenFile) return <button type="button" className={`${cls} text-brand-500 hover:underline`} onClick={() => onOpenFile(path)}>{path}</button>;
  return <span className={cls} title={path}>{path}</span>;
}

/** OpenCode-style unified diff: file header with +/− counts, numbered lines, additions and removals highlighted. */
function DiffView({ diff, path, onOpenFile }: { diff: AgentToolDiff; path?: string; onOpenFile?: (path: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  const MAX_LINES = 160;
  const rows = diff.hunks.flatMap(h => h.lines);
  const visible = showAll ? rows : rows.slice(0, MAX_LINES);
  if (!rows.length) return null;
  return <div className="overflow-hidden rounded-md border border-border bg-muted/20 text-xs">
    <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-2 py-1.5">
      <FileDiff aria-hidden className="h-3.5 w-3.5 shrink-0 text-brand-500" />
      <div className="min-w-0 flex-1">{path ? <FileLink path={path} onOpenFile={onOpenFile} /> : null}</div>
      <span className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
        <span className="text-green-600 dark:text-green-400">+{diff.linesAdded}</span>
        <span className="text-red-500">−{diff.linesRemoved}</span>
      </span>
      {path && <CopyButton text={path} title="Copy path" />}
    </div>
    {diff.hunks.length > 1 && <div className="border-b border-border px-2 py-1 text-[10px] text-muted-foreground">{diff.hunks.length} changed regions</div>}
    <div className="max-h-72 overflow-auto">
      {visible.map((l, i) => {
        const added = l.type === "add", removed = l.type === "del";
        return <div key={i} data-diff-line={l.type}
          className={`grid grid-cols-[3rem_3rem_1fr] font-mono text-[11px] leading-5 ${added ? "bg-green-500/10" : removed ? "bg-red-500/10" : ""}`}>
          <span className="select-none pr-2 text-right text-muted-foreground/60">{l.oldLine ?? ""}</span>
          <span className="select-none pr-2 text-right text-muted-foreground/60">{l.newLine ?? ""}</span>
          <span className={`whitespace-pre-wrap break-all pr-2 ${added ? "text-green-700 dark:text-green-400" : removed ? "text-red-700 dark:text-red-400" : "text-foreground/80"}`}>
            <span className="select-none inline-block w-3">{added ? "+" : removed ? "−" : " "}</span>{l.text}
          </span>
        </div>;
      })}
    </div>
    {rows.length > MAX_LINES && <button type="button" className="w-full border-t border-border px-2 py-1 text-[11px] text-brand-500 hover:underline" onClick={() => setShowAll(v => !v)}>
      {showAll ? "Show less" : `Show all ${rows.length} lines`}
    </button>}
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 border-t border-border px-2 py-1 text-[10px] text-muted-foreground">
      {diff.fragment && <span>Showing the replaced text only</span>}
      {diff.truncated && <span>Diff truncated</span>}
      {diff.note && <span>{diff.note}</span>}
    </div>
  </div>;
}

/** Line-numbered, scrollable code/text block (file reads, command output, fetched pages). */
function CodeView({ content, startLine = 1, label, maxHeight = "max-h-72", tone = "default" }: {
  content: string; startLine?: number; label?: string; maxHeight?: string; tone?: "default" | "error";
}) {
  const [showAll, setShowAll] = useState(false);
  const MAX_LINES = 200;
  const lines = content.replace(/\n$/, "").split("\n");
  const visible = showAll ? lines : lines.slice(0, MAX_LINES);
  const width = String(startLine + lines.length - 1).length;
  return <div className="space-y-1">
    <div className="flex items-center gap-2">
      {label && <p className="text-[11px] font-medium">{label}</p>}
      <CopyButton text={content} />
    </div>
    <div className={`group/tool relative overflow-auto rounded-md border border-border bg-muted/40 p-2 ${maxHeight}`}>
      <pre className={`text-xs whitespace-pre-wrap break-words ${tone === "error" ? "text-red-600 dark:text-red-400" : "text-foreground"}`}><code>
        {visible.map((line, i) => <span key={i} className="flex">
          <span className="w-8 shrink-0 select-none pr-3 text-right text-muted-foreground/50" style={{ minWidth: `${width + 1.5}ch` }}>{startLine + i}</span>
          <span className="min-w-0 flex-1">{line || " "}</span>
        </span>)}
      </code></pre>
    </div>
    {lines.length > MAX_LINES && <button type="button" className="text-[11px] text-brand-500 hover:underline" onClick={() => setShowAll(v => !v)}>
      {showAll ? "Show less" : `Show all ${lines.length} lines`}
    </button>}
  </div>;
}

function ToolPreview({ label, value }: { label: string; value?: string }) {
  if (!value) return null;
  return <div className="space-y-1">
    <p className="text-[11px] font-medium">{label}</p>
    <pre className="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-2 text-xs text-foreground whitespace-pre-wrap break-words"><code>{value}</code></pre>
  </div>;
}

function Badge({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "ok" | "bad" }) {
  const toneClass = tone === "ok" ? "text-green-600 dark:text-green-400" : tone === "bad" ? "text-red-500" : "text-muted-foreground";
  return <span className={`shrink-0 font-mono text-[11px] ${toneClass}`}>{children}</span>;
}

/** One-line outcome for the collapsed header. */
function outcomeBadges(a: Activity, detail: AgentToolDetail | undefined, streaming?: boolean): ReactNode {
  const outcome = a.result ?? (a.part.type === "tool_result" ? a.part : undefined);
  const failed = outcome?.data.success === false || !!detail?.error;
  const running = a.part.type === "tool_call" && !outcome && !!streaming;
  const duration = formatDuration(outcome?.data.durationMs ?? detail?.durationMs);
  if (running) return <Badge>running…</Badge>;
  if (failed) return <Badge tone="bad">failed</Badge>;
  if (!outcome) return <Badge>no result recorded</Badge>;
  return <>
    {detail?.diff?.hunks.length ? <><Badge tone="ok">+{detail.diff.linesAdded}</Badge><Badge tone="bad">−{detail.diff.linesRemoved}</Badge></> : null}
    {detail?.exitCode !== undefined && <Badge tone={detail.exitCode === 0 ? "ok" : "bad"}>exit {detail.exitCode}</Badge>}
    {detail?.meta?.count !== undefined && <Badge>{detail.meta.count} results</Badge>}
    {detail?.meta?.lines !== undefined && detail.kind === "read" && !detail.diff && <Badge>{detail.meta.lines} lines</Badge>}
    {duration && <Badge>{duration}</Badge>}
    {!detail?.diff?.hunks.length && detail?.exitCode === undefined && detail?.meta?.count === undefined && <span className="truncate text-[11px] text-muted-foreground/80">{outcome.data.friendlyMessage ?? "Done"}</span>}
  </>;
}

function ErrorBox({ message }: { message: string }) {
  return <div role="alert" className="flex items-start gap-2 rounded-md border border-red-500/30 bg-red-500/5 p-2 text-xs text-red-600 dark:text-red-400">
    <CircleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
    <pre className="min-w-0 whitespace-pre-wrap break-words font-sans"><code>{message}</code></pre>
  </div>;
}

/** The body of a tool card: what the tool was given and what it returned, by tool kind. */
function DetailBody({ a, detail, onOpenFile }: { a: Activity; detail: AgentToolDetail | undefined; onOpenFile?: (path: string) => void }) {
  const outcome = a.result ?? (a.part.type === "tool_result" ? a.part : undefined);
  const call = a.part.type === "tool_call" ? a.part : undefined;
  const path = detail?.target ?? call?.data.path ?? outcome?.data.path;
  const blocks: ReactNode[] = [];
  const key = (n: number) => `b${n}`;

  if (detail?.error ?? outcome?.data.error) blocks.push(<ErrorBox key={key(0)} message={detail?.error ?? outcome?.data.error!} />);

  switch (detail?.kind) {
    case "edit":
    case "create":
      if (detail.diff?.hunks.length) blocks.push(<DiffView key={key(1)} diff={detail.diff} path={path} onOpenFile={onOpenFile} />);
      else if (detail.meta?.replaced) blocks.push(<p key={key(1)} className="text-[11px] text-muted-foreground">Replaced the entire file</p>);
      if (!detail.diff && path) blocks.push(<p key={key(2)} className="text-[11px] text-muted-foreground">No line-level diff was recorded for this change</p>);
      break;
    case "read":
      if (path) blocks.push(<p key={key(1)} className="text-[11px] text-muted-foreground">Read <FileLink path={path} onOpenFile={onOpenFile} />{detail.range?.offset ? <> · from line {detail.range.offset}{detail.range.limit ? `, ${detail.range.limit} lines` : ""}</> : null}{detail.meta?.lines ? <> · {detail.meta.lines} lines</> : null}</p>);
      if (detail.content) blocks.push(<CodeView key={key(2)} content={detail.content} startLine={detail.range?.offset ?? 1} />);
      break;
    case "run":
      if (detail.command) blocks.push(
        <div key={key(1)} className="group/tool relative overflow-auto rounded-md border border-border bg-muted/40 px-2 py-1.5 pr-8 font-mono text-[11px] text-foreground">
          <pre className="whitespace-pre-wrap break-all"><code><span className="select-none text-muted-foreground/60">$ </span>{detail.command}</code></pre>
          <div className="absolute right-1 top-1"><CopyButton text={detail.command} title="Copy command" /></div>
        </div>,
      );
      if (detail.stdout) blocks.push(<CodeView key={key(2)} content={detail.stdout} label="Output" maxHeight="max-h-64" />);
      if (detail.stderr) blocks.push(<CodeView key={key(3)} content={detail.stderr} label="Stderr" maxHeight="max-h-48" tone="error" />);
      break;
    case "search":
    case "list":
      if (detail.items?.length) blocks.push(
        <div key={key(1)} className="max-h-56 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] text-foreground/85">
          {detail.items.map((item, i) => <div key={i} className="truncate" title={item}>{item}</div>)}
          {typeof detail.meta?.count === "number" && detail.meta.count > detail.items.length && <div className="pt-1 text-muted-foreground">… {detail.meta.count - detail.items.length} more</div>}
        </div>,
      );
      if (detail.content) blocks.push(<CodeView key={key(2)} content={detail.content} maxHeight="max-h-64" />);
      break;
    case "fetch":
      if (path) blocks.push(<p key={key(1)} className="text-[11px]"><a href={path} target="_blank" rel="noreferrer" className="break-all font-mono text-brand-500 hover:underline">{path}</a>{typeof detail.meta?.status === "number" ? <span className="text-muted-foreground"> · HTTP {detail.meta.status}</span> : null}</p>);
      if (detail.content) blocks.push(<CodeView key={key(2)} content={detail.content} label="Page text" maxHeight="max-h-64" />);
      break;
    case "task":
      if (detail.content) blocks.push(<CodeView key={key(1)} content={detail.content} label="Task" maxHeight="max-h-40" />);
      if (detail.stdout) blocks.push(<CodeView key={key(2)} content={detail.stdout} label="Result" maxHeight="max-h-64" />);
      break;
    default:
      break;
  }
  // Fallback for anything without a structured body: show the raw previews.
  if (!blocks.length || (detail?.kind === "other")) {
    const input = call?.data.previewInput ?? outcome?.data.previewInput;
    const output = outcome?.data.previewOutput ?? call?.data.previewOutput;
    if (input && !detail?.command) blocks.push(<ToolPreview key={key(8)} label="Input" value={input} />);
    if (output && !detail?.content && !detail?.stdout) blocks.push(<ToolPreview key={key(9)} label="Output" value={output} />);
    if (!blocks.length && path) blocks.push(<p key={key(7)} className="text-[11px] text-muted-foreground"><FileLink path={path} onOpenFile={onOpenFile} /></p>);
  }
  if (!blocks.length) blocks.push(<p className="text-[11px] text-muted-foreground/70">{outcome ? "No details were recorded for this call" : "Waiting for the result…"}</p>);
  return <div className="ml-2 space-y-2 border-l border-border pb-2 pl-3 text-xs text-muted-foreground">{blocks}</div>;
}

function ToolRow({ activity, streaming, onOpenFile }: { activity: Activity; streaming?: boolean; onOpenFile?: (path: string) => void }) {
  const { part, result } = activity;
  const outcome = result ?? (part.type === "tool_result" ? part : undefined);
  const detail = activityDetail(activity);
  const failed = outcome?.data.success === false || !!detail?.error;
  const running = part.type === "tool_call" && !outcome && streaming;
  const open = streaming && (running || failed);
  const title = detail?.title ?? part.data.name.replace(/_/g, " ");
  return <details data-agent-part={part.type} data-tool-kind={detail?.kind} open={open || undefined} className="group/tool">
    <summary className={summaryClass} title={title}>
      <Icon kind={detail?.kind} />
      <span className={`min-w-0 truncate font-medium ${failed ? "text-red-500" : "text-foreground/85"}`}>{title}</span>
      {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {failed && !open && <XCircle className="h-3.5 w-3.5 text-red-500" />}
      <span className="ml-auto flex shrink-0 items-center gap-2">{outcomeBadges(activity, detail, streaming)}</span>
      <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-open/tool:rotate-90" />
    </summary>
    <DetailBody a={activity} detail={detail} onOpenFile={onOpenFile} />
  </details>;
}

function fileName(path: string | undefined): string {
  return path ? path.split(/[\\/]/).pop() ?? path : "";
}

/** OpenCode-style summary for a run of tools: "Edited a.tsx, b.tsx · Read 3 files · Ran 2 commands". */
function summarizeGroup(activities: Activity[]): string {
  const kinds = activities.map(a => activityDetail(a));
  const names = (list: AgentToolKind[]) => {
    const items = kinds.filter((k): k is AgentToolDetail => !!k && list.includes(k.kind));
    const files = [...new Set(items.map(k => fileName(k.target)).filter(Boolean))];
    const label = list.includes("edit") ? "Edited" : "Created";
    return `${label} ${files.slice(0, 2).join(", ")}${files.length > 2 ? ` +${files.length - 2}` : ""}`;
  };
  const count = (kind: AgentToolKind, singular: string, plural = singular + "s") => {
    const n = kinds.filter(k => k?.kind === kind).length;
    return n ? `${n === 1 ? `1 ${singular}` : `${n} ${plural}`}` : "";
  };
  const parts = [
    ...(kinds.some(k => k?.kind === "edit") ? [names(["edit"])] : []),
    ...(kinds.some(k => k?.kind === "create") ? [names(["create"])] : []),
    count("read", "file read", "file reads"),
    count("run", "command"),
    count("search", "search"),
    count("list", "listing"),
    count("fetch", "page fetched"),
    count("task", "task"),
  ].filter(Boolean);
  const covered = new Set(["edit", "create", "read", "run", "search", "list", "fetch", "task"]);
  const other = kinds.filter(k => k && !covered.has(k.kind)).length;
  if (other) parts.push(`${other} more`);
  return parts.join(" · ");
}

function ToolGroup({ activities, streaming, onOpenFile }: { activities: Activity[]; streaming?: boolean; onOpenFile?: (path: string) => void }) {
  const rows = activities.map(a => <ToolRow key={a.part.seq} activity={a} streaming={streaming} onOpenFile={onOpenFile} />);
  if (rows.length === 1) return rows[0];
  if (rows.length === 0) return null;
  const failed = activities.filter(a => { const d = activityDetail(a); const o = a.result ?? (a.part.type === "tool_result" ? a.part : undefined); return o?.data.success === false || !!d?.error; }).length;
  const anyOpen = streaming && activities.some(a => { const d = activityDetail(a); const o = a.result ?? (a.part.type === "tool_result" ? a.part : undefined); return !o || o.data.success === false || !!d?.error; });
  return <details data-agent-group="tools" open={anyOpen || undefined} className="group/tools">
    <summary className={summaryClass}>
      <Icon kind={activityDetail(activities[0]!)?.kind} />
      <span className="min-w-0 truncate">{summarizeGroup(activities)}</span>
      {failed > 0 && <span className="shrink-0 text-red-500">{failed} failed</span>}
      <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0 transition-transform group-open/tools:rotate-90" />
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
    parts.push({ seq: parts.length + 1, at: i, type: "tool_call", data: { ...data, detail: buildToolDetail(call.name, call.path ? { path: call.path } : undefined, undefined) } });
    if (call.status && call.status !== "running") parts.push({ seq: parts.length + 1, at: i, type: "tool_result", data: { ...data, success: call.status === "completed" } });
  });
  return parts;
}

