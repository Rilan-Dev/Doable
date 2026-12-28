"use client";

import { useMemo, useState } from "react";
import { Check, CheckCircle2, ChevronDown, Clipboard, FileCode2, Loader2, Plug, Search, Terminal, Wrench, XCircle } from "lucide-react";
import type { AgentTimelinePart, AgentApproval } from "@orbin/shared/types/agent-timeline";
import { apiFetch } from "@/lib/api";
import { useEditorStore } from "../hooks/use-editor-store";
import { renderMarkdown } from "./chat-message-helpers";
import { ApprovalCard } from "./approval-card";
import { UserInputCard } from "./user-input-card";

type ToolPart = Extract<AgentTimelinePart, { type: "tool_call" | "tool_result" }>;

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

function ToolRow({ part, related, projectId, streaming, onOpenFile }: {
  part: ToolPart; related?: ToolPart; projectId?: string | null; streaming?: boolean; onOpenFile?: (path: string) => void;
}) {
  const call = part.type === "tool_call";
  const result = call ? related : part;
  const failed = result?.data.success === false;
  const duration = result && related && call ? Math.max(0, result.at - part.at) : undefined;
  const status = result ? (failed ? "Failed" : result.data.success === true ? "Finished" : "Result received") : streaming ? "Running" : "No result recorded";
  const input = part.data.input;
  const output = part.data.output;
  const code = input ? toolInputText(input) : undefined;
  const path = part.data.path;
  const safePath = path && !path.startsWith("/") && !path.split(/[\\/]/).includes("..") && !/^[a-z]:/i.test(path);
  return <div data-agent-part={part.type} data-agent-seq={part.seq} className="min-w-0 rounded-lg border border-border/70 bg-muted/15 px-3 py-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground"><ToolIcon name={part.data.name} server={part.data.serverName} /></span>
      <span className="min-w-0 break-all font-medium text-foreground">{part.data.name}</span>
      {part.data.serverName && <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">MCP · {part.data.serverName}</span>}
      <span className={"inline-flex items-center gap-1 text-muted-foreground " + (failed ? "text-red-500" : "")}>
        {result ? failed ? <XCircle className="h-3.5 w-3.5" /> : result.data.success === true ? <CheckCircle2 className="h-3.5 w-3.5" /> : null :
          streaming ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        {call ? status : failed ? "Result failed" : "Result"}
      </span>
      {duration !== undefined && <span className="text-muted-foreground">{duration < 1000 ? duration + " ms" : (duration / 1000).toFixed(1) + " s"}</span>}
    </div>
    {path && <div className="mt-1 text-muted-foreground">{projectId && safePath ? <FileLink path={path} projectId={projectId} onOpen={onOpenFile} /> : path}</div>}
    {part.data.friendlyMessage && !call && <p className="mt-1 text-muted-foreground">{part.data.friendlyMessage}</p>}
    {(code || output) && <details className="mt-2">
      <summary className="flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground">
        <ChevronDown className="h-3.5 w-3.5" /> {code ? code.diff ? "View changes" : "View input" : "View output"}
      </summary>
      <div className="mt-2 space-y-2">
        {code && <CodeBlock text={code.text} diff={code.diff} />}
        {output && <CodeBlock text={output} />}
      </div>
    </details>}
  </div>;
}

/** Project the same ordered parts during streaming and after history reload. */
export function AgentTimeline({ parts, approvals, projectId, onResume, streaming, onOpenFile }: {
  parts: AgentTimelinePart[]; approvals?: AgentApproval[]; projectId?: string | null;
  onResume?: (id: string) => void; streaming?: boolean; onOpenFile?: (path: string) => void;
}) {
  const tools = useMemo(() => {
    const calls = new Map<string, ToolPart>(), results = new Map<string, ToolPart>();
    for (const part of parts) {
      if ((part.type === "tool_call" || part.type === "tool_result") && part.data.toolCallId) {
        (part.type === "tool_call" ? calls : results).set(part.data.toolCallId, part);
      }
    }
    return { calls, results };
  }, [parts]);
  return <div className="min-w-0 space-y-2">
    {parts.map(part => {
      if (part.type === "text") return <div key={part.seq} data-agent-part="text" data-agent-seq={part.seq} className="prose-editor text-sm leading-relaxed text-foreground"
        dangerouslySetInnerHTML={{ __html: renderMarkdown(part.data) }} />;
      if (part.type === "user_input_request") return projectId
        ? <UserInputCard key={part.seq} projectId={projectId} {...part.data} onAnswered={() => {}} />
        : <p key={part.seq} className="text-xs text-muted-foreground">Input requested · {part.data.prompt}</p>;
      if (part.type === "approval_request") {
        const approval = approvals?.find(a => a.id === part.data.id) ?? part.data;
        return projectId ? <ApprovalCard key={part.seq} projectId={projectId} approval={approval} onResume={onResume} /> : null;
      }
      const id = part.data.toolCallId;
      const related = id ? (part.type === "tool_call" ? tools.results.get(id) : tools.calls.get(id)) : undefined;
      return <ToolRow key={part.seq} part={part} related={related} projectId={projectId} streaming={streaming} onOpenFile={onOpenFile} />;
    })}
  </div>;
}
