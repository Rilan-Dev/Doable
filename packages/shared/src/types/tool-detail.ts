/**
 * Structured, display-ready description of a single agent tool call.
 *
 * Used by the API (to persist and stream tool events) and by the web app (to
 * render OpenCode / OpenHands style tool cards: what the tool was used for,
 * what it was given, what it returned, and why it failed when it did).
 *
 * Pure TypeScript — no Node APIs — so it runs on both sides of the wire.
 */
import { redactToolText } from "./agent-timeline";

export type AgentToolKind =
  | "read" | "edit" | "create" | "delete" | "rename"
  | "run" | "search" | "list" | "fetch" | "task" | "plan" | "deploy" | "other";

export interface AgentToolDiffLine { type: "ctx" | "add" | "del"; text: string; oldLine?: number; newLine?: number }
export interface AgentToolDiffHunk { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: AgentToolDiffLine[] }
export interface AgentToolDiff {
  hunks: AgentToolDiffHunk[];
  linesAdded: number;
  linesRemoved: number;
  truncated?: boolean;
  /** Set when the diff only shows the replaced text (no surrounding file context). */
  fragment?: boolean;
  note?: string;
}

export interface AgentToolDetail {
  kind: AgentToolKind;
  /** Human header, e.g. "Edited app/layout.tsx", "Ran npm run build". */
  title: string;
  /** File path, URL, pattern or command the tool acted on. */
  target?: string;
  command?: string;
  exitCode?: number;
  durationMs?: number;
  stdout?: string;
  stderr?: string;
  /** Main text payload: file contents for reads, page text for fetches, task results. */
  content?: string;
  /** Result lists: files, matches, options. */
  items?: string[];
  range?: { offset?: number; limit?: number };
  diff?: AgentToolDiff;
  /** Real failure reason, verbatim from the tool. */
  error?: string;
  meta?: Record<string, string | number | boolean>;
}

type Args = Record<string, unknown> | undefined;
type Op = { type: "ctx" | "add" | "del"; text: string };

const KIND_RULES: Array<[RegExp, AgentToolKind]> = [
  [/^read_/, "read"],
  [/^(bash|shell|sh|powershell|pwsh|exec|execute|run_command|terminal|command|run)$/, "run"],
  [/bash|shell|powershell|run_command|terminal|exec_command/, "run"],
  [/^(read_file|read|view|cat|open_file|read_text_file)$/, "read"],
  [/^read/, "read"],
  [/^(edit_file|edit|str_replace|apply_patch|patch|update_file|replace_in_file)$/, "edit"],
  [/^(edit|apply_patch|patch|update_file|replace_in_file)/, "edit"],
  [/^(create_file|write_file|write|create|write_to_file|new_file)$/, "create"],
  [/^(delete_file|remove_file|remove|rm|delete|unlink)$/, "delete"],
  [/^(rename|move_file|mv|rename_file)$/, "rename"],
  [/^(web_search|search_web|internet_search|brave_search|bing_search|google_search)$/, "search"],
  [/^(grep|search|find|glob|file_search|ripgrep|code_search|search_files|list_code_definitions)$/, "search"],
  [/^(list_files|list_dir|ls|list_directory|directory_tree|list)$/, "list"],
  [/^(web_fetch|fetch|http|http_get|get_url|open_url|browse|browser_\w+)$/, "fetch"],
  [/^(task|subagent|spawn_agent|run_subagent|agent|delegate)$/, "task"],
  [/^(report_intent|create_plan|mark_step_complete|ask_clarification|todo|update_plan|todowrite|todoread)$/, "plan"],
  [/^(deploy|deploy_preview|publish|deploy_site)$/, "deploy"],
];

export function classifyTool(name: string): AgentToolKind {
  const n = (name ?? "").toLowerCase();
  for (const [re, kind] of KIND_RULES) if (re.test(n)) return kind;
  if (/^mcp_/.test(n)) {
    if (/search|find|query/.test(n)) return "search";
    if (/list|ls_/.test(n)) return "list";
    if (/fetch|get_|read|download/.test(n)) return "fetch";
    if (/delete|remove/.test(n)) return "delete";
    if (/create|write|update|edit|insert|upload/.test(n)) return "edit";
    if (/run|exec|execute|bash|shell/.test(n)) return "run";
  }
  return "other";
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
function firstString(args: Args, keys: string[]): string | undefined {
  for (const k of keys) { const v = str(args?.[k]); if (v) return v; }
  return undefined;
}
export function toolFilePath(args: Args): string | undefined {
  return firstString(args, ["path", "filePath", "file", "filename", "target", "target_file", "relativePath"]);
}
export function clipText(s: string, n: number): string {
  return s.length > n ? s.slice(0, Math.max(0, n - 1)) + "…" : s;
}
function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Human header for a tool call: verb + target. */
export function toolTitle(kind: AgentToolKind, name: string, args: Args): string {
  const n = (name ?? "").toLowerCase();
  const file = toolFilePath(args);
  const prettyName = (name ?? "tool").replace(/^mcp_/, "").replace(/[_-]+/g, " ").trim();
  const capitalised = prettyName.charAt(0).toUpperCase() + prettyName.slice(1);
  switch (kind) {
    case "read": {
      const title = file ? `Read ${file}` : "Read file";
      const offset = Number(args?.offset ?? args?.start_line);
      const limit = Number(args?.limit ?? args?.end_line);
      if (Number.isFinite(offset) && offset > 0) {
        return `${title} · from line ${offset}${Number.isFinite(limit) && limit > 0 ? `, ${limit} lines` : ""}`;
      }
      return title;
    }
    case "edit": return file ? `Edited ${file}` : "Edited file";
    case "create": return file ? `Created ${file}` : "Created file";
    case "delete": return file ? `Deleted ${file}` : "Deleted file";
    case "rename": {
      const to = firstString(args, ["new_path", "newPath", "to", "destination", "new_name"]);
      return file && to ? `Renamed ${file} → ${to}` : file ? `Renamed ${file}` : "Renamed file";
    }
    case "run": {
      if (/install|add_package|npm_install|pip_install/.test(n)) {
        const pkgs = firstString(args, ["packages", "package", "name"]) ?? "";
        return `Installed ${oneLine(pkgs) || "packages"}`;
      }
      const cmd = str(args?.command) ?? str(args?.cmd) ?? firstString(args, ["input", "script"]);
      return cmd ? `Ran ${clipText(oneLine(cmd), 72)}` : capitalised;
    }
    case "search": {
      const pattern = firstString(args, ["pattern", "query", "q", "search", "regex", "term"]);
      const web = /web|internet|brave|bing|google/.test(n);
      if (web) return pattern ? `Searched the web for “${clipText(oneLine(pattern), 60)}”` : "Searched the web";
      const dir = firstString(args, ["path", "directory", "dir", "include"]);
      if (/glob/.test(n)) return pattern ? `Searched for files matching ${clipText(pattern, 60)}${dir ? ` in ${dir}` : ""}` : "Searched files";
      return pattern ? `Searched for “${clipText(oneLine(pattern), 60)}”${dir ? ` in ${dir}` : ""}` : "Searched project";
    }
    case "list": {
      const dir = firstString(args, ["directory", "dir", "path"]);
      return `Listed ${dir && dir !== "." ? dir : "project files"}`;
    }
    case "fetch": {
      const url = firstString(args, ["url", "uri", "href", "link"]);
      return url ? `Fetched ${clipText(url, 90)}` : "Fetched page";
    }
    case "task": {
      const what = firstString(args, ["description", "prompt", "task", "message", "query", "input"]);
      return what ? `Task · ${clipText(oneLine(what), 80)}` : "Ran sub-agent task";
    }
    case "plan": {
      if (/report_intent/.test(n)) return "Reported intent";
      if (/clarif/.test(n)) return "Asked a question";
      if (/mark_step|step_complete/.test(n)) return "Marked step complete";
      if (/todo|plan/.test(n)) return "Updated plan";
      return capitalised;
    }
    case "deploy": return /preview/.test(n) ? "Got preview URL" : "Deployed";
    default: {
      const prompt = str(args?.prompt);
      return /image/.test(n) ? `Generated image${prompt ? ` · ${clipText(oneLine(prompt), 60)}` : ""}` : capitalised;
    }
  }
}

// ─── Result parsing ────────────────────────────────────────────────────────

export interface ParsedToolResult {
  ok?: boolean;
  error?: string;
  text?: string;
  payload?: Record<string, unknown>;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  durationMs?: number;
}

const PASSTHROUGH_KEYS = new Set([
  "resultType", "success", "error", "textResultForLlm", "content", "contents", "detailedContent",
  "binaryResultsForLlm", "toolTelemetry", "sessionLog", "stdout", "stderr", "output", "message",
  "exitCode", "exit_code", "durationMs", "duration_ms", "duration",
]);

function tryParseJson(s: string): unknown {
  const t = s.trim();
  if (!(t.startsWith("{") || t.startsWith("["))) return undefined;
  try { return JSON.parse(t); } catch { return undefined; }
}

function merge(out: ParsedToolResult, inner: ParsedToolResult): void {
  out.ok ??= inner.ok;
  out.error ??= inner.error;
  out.stdout ??= inner.stdout;
  out.stderr ??= inner.stderr;
  out.exitCode ??= inner.exitCode;
  out.durationMs ??= inner.durationMs;
  if (inner.payload) out.payload = { ...(out.payload ?? {}), ...inner.payload };
}

/** Normalise the many shapes a tool result can take into one. Never throws. */
export function parseToolResult(result: unknown, depth = 0): ParsedToolResult {
  const out: ParsedToolResult = {};
  if (result === undefined || result === null || depth > 5) return out;
  if (typeof result === "string") {
    const parsed = tryParseJson(result);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      merge(out, parseToolResult(parsed, depth + 1));
    }
    out.text = result;
    return out;
  }
  if (Array.isArray(result)) {
    // MCP-style content blocks (text / terminal) or a bare list.
    const texts: string[] = [];
    for (const block of result) {
      if (typeof block === "string") { texts.push(block); continue; }
      if (!block || typeof block !== "object") continue;
      const b = block as Record<string, unknown>;
      if (b.type === "text" && typeof b.text === "string") texts.push(b.text);
      else if (b.type === "terminal" && typeof b.text === "string") {
        if (typeof b.exitCode === "number" && b.exitCode !== 0) out.stderr = (out.stderr ?? "") + b.text;
        else out.stdout = (out.stdout ?? "") + b.text;
      }
      if (typeof b.exitCode === "number" && out.exitCode === undefined) out.exitCode = b.exitCode;
    }
    if (texts.length) out.text = texts.join("\n");
    return out;
  }
  if (typeof result !== "object") { out.text = String(result); return out; }
  const r = result as Record<string, unknown>;
  if (typeof r.resultType === "string" && ["failure", "denied", "rejected"].includes(r.resultType)) out.ok = false;
  if (typeof r.success === "boolean") out.ok = r.success;
  if (typeof r.error === "string" && r.error) out.error = r.error;
  else if (r.error && typeof r.error === "object" && typeof (r.error as { message?: unknown }).message === "string") {
    out.error = (r.error as { message: string }).message;
  }
  if (typeof r.textResultForLlm === "string") merge(out, parseToolResult(r.textResultForLlm, depth + 1));
  if (typeof r.content === "string") {
    const inner = parseToolResult(r.content, depth + 1);
    merge(out, inner);
    // A plain-text `content` (not a JSON envelope) is the tool's own payload:
    // file contents for reads, page text for fetches, a sub-agent's answer.
    if (tryParseJson(r.content) === undefined && r.content) {
      out.text ??= r.content;
      out.payload = { content: r.content, ...(out.payload ?? {}) };
    }
  } else if (r.content && typeof r.content === "object") merge(out, parseToolResult(r.content, depth + 1));
  if (Array.isArray(r.contents)) merge(out, parseToolResult(r.contents, depth + 1));
  if (typeof r.detailedContent === "string") merge(out, parseToolResult(r.detailedContent, depth + 1));
  if (typeof r.text === "string" && r.text) out.text ??= r.text;
  if (typeof r.detailedContent === "string" && !out.text) out.text = r.detailedContent;
  for (const k of ["stdout", "output", "stdOut", "outputText"] as const) if (typeof r[k] === "string" && r[k]) out.stdout ??= r[k] as string;
  for (const k of ["stderr", "stdErr", "errorOutput"] as const) if (typeof r[k] === "string" && r[k]) out.stderr ??= r[k] as string;
  for (const k of ["exitCode", "exit_code"] as const) if (typeof r[k] === "number") out.exitCode ??= r[k] as number;
  for (const k of ["durationMs", "duration_ms", "duration"] as const) if (typeof r[k] === "number") out.durationMs ??= r[k] as number;
  if (out.error === undefined && out.ok === false && typeof r.message === "string" && r.message) out.error = r.message;
  if (out.text === undefined && typeof r.message === "string" && r.message) out.text = r.message;
  // Everything else is the tool's own structured payload (path, files, lines, url, …).
  const payload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) if (!PASSTHROUGH_KEYS.has(k)) payload[k] = v;
  if (Object.keys(payload).length) out.payload = { ...payload, ...(out.payload ?? {}) };
  return out;
}

// ─── Line diff ─────────────────────────────────────────────────────────────

const MAX_DP_CELLS = 2_500_000;
const MAX_HUNKS = 12, MAX_DIFF_LINES = 400;

function hunksFromOps(ops: Op[], context: number, flags: { fragment?: boolean; note?: string }): AgentToolDiff {
  const linesAdded = ops.filter(o => o.type === "add").length;
  const linesRemoved = ops.filter(o => o.type === "del").length;
  if (!linesAdded && !linesRemoved) return { hunks: [], linesAdded: 0, linesRemoved: 0, ...flags };

  let oldLine = 1, newLine = 1;
  const numbered = ops.map(op => {
    const line: AgentToolDiffLine = {
      type: op.type, text: op.text,
      oldLine: op.type === "add" ? undefined : oldLine,
      newLine: op.type === "del" ? undefined : newLine,
    };
    if (op.type !== "add") oldLine++;
    if (op.type !== "del") newLine++;
    return line;
  });

  const hunks: AgentToolDiffHunk[] = [];
  let current: AgentToolDiffLine[] = [];
  let ctxRun: AgentToolDiffLine[] = [];
  const flush = () => {
    if (!current.length) return;
    hunks.push({
      oldStart: current.find(l => l.oldLine !== undefined)?.oldLine ?? 1,
      oldLines: current.filter(l => l.oldLine !== undefined).length,
      newStart: current.find(l => l.newLine !== undefined)?.newLine ?? 1,
      newLines: current.filter(l => l.newLine !== undefined).length,
      lines: current,
    });
    current = [];
  };
  for (const line of numbered) {
    if (line.type === "ctx") { ctxRun.push(line); continue; }
    if (current.length === 0) {
      current = ctxRun.slice(Math.max(0, ctxRun.length - context));
    } else if (ctxRun.length > 2 * context) {
      current.push(...ctxRun.slice(0, context));
      flush();
      current = ctxRun.slice(Math.max(0, ctxRun.length - context));
    } else {
      current.push(...ctxRun);
    }
    ctxRun = [];
    current.push(line);
  }
  if (current.length) {
    current.push(...ctxRun.slice(0, context));
    flush();
  }

  let truncated = false;
  let out = hunks;
  if (out.length > MAX_HUNKS) { out = out.slice(0, MAX_HUNKS); truncated = true; }
  let total = out.reduce((n, h) => n + h.lines.length, 0);
  while (total > MAX_DIFF_LINES && out.length > 1) {
    out = out.slice(0, -1); truncated = true;
    total = out.reduce((n, h) => n + h.lines.length, 0);
  }
  return { hunks: out, linesAdded, linesRemoved, truncated: truncated || undefined, ...flags };
}

/** Unified diff hunks with line numbers. Very large changes degrade to a replace block. */
export function diffLines(oldText: string, newText: string, context = 3): AgentToolDiff {
  const a = oldText.split("\n"), b = newText.split("\n");
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const midA = a.slice(p, a.length - s), midB = b.slice(p, b.length - s);

  const ops: Op[] = [];
  for (let i = 0; i < p; i++) ops.push({ type: "ctx", text: a[i]! });

  if (midA.length && midB.length && midA.length * midB.length > MAX_DP_CELLS) {
    for (const t of midA) ops.push({ type: "del", text: t });
    for (const t of midB) ops.push({ type: "add", text: t });
    for (let i = a.length - s; i < a.length; i++) ops.push({ type: "ctx", text: a[i]! });
    return hunksFromOps(ops, context, { note: "Change too large for a line-level diff; showing the replaced region." });
  }
  if (midA.length || midB.length) {
    const n = midA.length, m = midB.length, width = m + 1;
    // Longest common subsequence over the changed middle (prefix/suffix are shared).
    const dp = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * width + j] = midA[i] === midB[j]
          ? dp[(i + 1) * width + j + 1]! + 1
          : Math.max(dp[(i + 1) * width + j]!, dp[i * width + j + 1]!);
      }
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) { ops.push({ type: "ctx", text: midA[i]! }); i++; j++; }
      else if (dp[(i + 1) * width + j]! >= dp[i * width + j + 1]!) { ops.push({ type: "del", text: midA[i]! }); i++; }
      else { ops.push({ type: "add", text: midB[j]! }); j++; }
    }
    while (i < n) { ops.push({ type: "del", text: midA[i]! }); i++; }
    while (j < m) { ops.push({ type: "add", text: midB[j]! }); j++; }
  }
  for (let i = a.length - s; i < a.length; i++) ops.push({ type: "ctx", text: a[i]! });
  return hunksFromOps(ops, context, {});
}

/** Diff that shows only the replaced text (used when previous file contents are unavailable). */
export function fragmentDiff(oldText: string | undefined, newText: string | undefined): AgentToolDiff | undefined {
  if (!oldText && !newText) return undefined;
  const ops: Op[] = [];
  for (const t of (oldText ?? "").split("\n")) if (oldText) ops.push({ type: "del", text: t });
  for (const t of (newText ?? "").split("\n")) if (newText) ops.push({ type: "add", text: t });
  return hunksFromOps(ops, 0, { fragment: true });
}

// ─── Detail builder ────────────────────────────────────────────────────────

const MAX_CONTENT = 8000, MAX_ITEMS = 100;

function cap(s: string | undefined, n = MAX_CONTENT): string | undefined {
  if (s === undefined) return undefined;
  return s.length > n ? s.slice(0, n) + `\n… ${Math.max(0, s.length - n).toLocaleString()} more characters` : s;
}

export interface BuildToolDetailOptions {
  /** Error reported by the runtime (SDK `data.error`) when the payload has none. */
  error?: unknown;
  durationMs?: number;
  /** Structured detail produced by the tool itself (via toolTelemetry.detail). */
  telemetry?: unknown;
}

function friendlyFailure(name: string): string {
  const n = name.toLowerCase();
  if (/read|view|cat/.test(n)) return "The file could not be read";
  if (/edit|patch|replace/.test(n)) return "The file could not be edited";
  if (/create|write/.test(n)) return "The file could not be created";
  if (/bash|shell|exec|command|run/.test(n)) return "The command failed";
  if (/search|grep|find/.test(n)) return "The search failed";
  return "The tool call failed";
}

function errorMessage(error: unknown): string | undefined {
  if (typeof error === "string" && error) return error;
  if (error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string") {
    return (error as { message: string }).message;
  }
  return undefined;
}

/** Build the display model for one tool call from its arguments and raw result. */
export function buildToolDetail(
  name: string, args: Args, result: unknown, opts: BuildToolDetailOptions = {},
): AgentToolDetail {
  const kind = classifyTool(name);
  const parsed = result === undefined ? ({} as ParsedToolResult) : parseToolResult(result);
  const payload = parsed.payload ?? {};
  const runtimeError = errorMessage(opts.error);
  const base = opts.telemetry && typeof opts.telemetry === "object" && typeof (opts.telemetry as { kind?: unknown }).kind === "string"
    ? (opts.telemetry as AgentToolDetail)
    : undefined;
  const file = toolFilePath(args) ?? (typeof payload.path === "string" ? payload.path : undefined);

  const detail: AgentToolDetail = {
    kind,
    title: toolTitle(kind, name, args),
    target: file ?? firstString(args, ["url", "pattern", "query", "command"]),
  };
  if (base?.diff) detail.diff = base.diff;
  if (base?.meta) detail.meta = { ...base.meta };

  const ok = parsed.ok ?? (runtimeError !== undefined ? false : undefined);
  if (ok === false) {
    detail.error = cap(parsed.error ?? runtimeError ?? friendlyFailure(name), 2000)!;
  }
  const duration = opts.durationMs ?? parsed.durationMs;
  if (typeof duration === "number" && Number.isFinite(duration)) detail.durationMs = Math.round(duration);

  switch (kind) {
    case "run": {
      const command = firstString(args, ["command", "cmd", "input", "script"]);
      if (command) detail.command = cap(command, 4000);
      const stdout = parsed.stdout ?? (typeof payload.output === "string" ? payload.output : undefined);
      if (stdout) detail.stdout = cap(stdout);
      if (parsed.stderr) detail.stderr = cap(parsed.stderr);
      if (typeof parsed.exitCode === "number") detail.exitCode = parsed.exitCode;
      if (payload.oomKilled === true) detail.exitCode ??= 137;
      break;
    }
    case "read": {
      const content = typeof payload.content === "string" ? payload.content : undefined;
      if (content) detail.content = cap(content);
      const offset = Number(args?.offset ?? args?.start_line);
      const limit = Number(args?.limit ?? args?.end_line);
      if (Number.isFinite(offset) && offset > 0) detail.range = { offset, ...(Number.isFinite(limit) && limit > 0 ? { limit } : {}) };
      const lines = typeof payload.lines === "number" ? payload.lines : content ? content.split("\n").length : undefined;
      if (lines !== undefined) detail.meta = { lines, ...(detail.meta ?? {}) };
      break;
    }
    case "edit":
    case "create": {
      if (!detail.diff) {
        if (kind === "edit" && typeof args?.old_string === "string" && typeof args?.new_string === "string") {
          detail.diff = fragmentDiff(args.old_string, args.new_string);
        } else if (kind === "create" && typeof args?.content === "string") {
          detail.diff = fragmentDiff(undefined, args.content);
        } else if (kind === "edit" && typeof args?.content === "string") {
          detail.meta = { replaced: "entire file", ...(detail.meta ?? {}) };
        }
      }
      const added = typeof payload.linesAdded === "number" ? payload.linesAdded : detail.diff?.linesAdded;
      const removed = typeof payload.linesRemoved === "number" ? payload.linesRemoved : detail.diff?.linesRemoved;
      detail.meta = {
        ...(added !== undefined ? { linesAdded: added } : {}),
        ...(removed !== undefined ? { linesRemoved: removed } : {}),
        ...(detail.meta ?? {}),
      };
      break;
    }
    case "list":
    case "search": {
      const raw = payload.files ?? payload.items ?? payload.results ?? payload.matches ?? payload.paths ?? payload.output;
      let items: string[] | undefined;
      if (Array.isArray(raw)) {
        items = raw.map(item => {
          if (typeof item === "string") return item;
          if (!item || typeof item !== "object") return String(item);
          const o = item as Record<string, unknown>;
          const where = [toolFilePath(o), firstString(o, ["line", "lineNumber"] as const)].filter(Boolean).join(":");
          const preview = firstString(o, ["text", "preview", "match", "snippet"]);
          return [where, preview ? `— ${clipText(oneLine(preview), 100)}` : ""].filter(Boolean).join(" ");
        });
      } else if (typeof raw === "string" && raw) items = raw.split("\n").filter(Boolean);
      if (items?.length) detail.items = items.slice(0, MAX_ITEMS);
      const count = typeof payload.count === "number" ? payload.count : items?.length;
      if (typeof count === "number") detail.meta = { count, ...(detail.meta ?? {}) };
      if (!items?.length && parsed.text) detail.content = cap(parsed.text);
      break;
    }
    case "fetch": {
      const content = (["content", "text", "markdown", "body"] as const).map(k => payload[k]).find((v): v is string => typeof v === "string" && !!v) ?? parsed.text;
      if (content) detail.content = cap(content);
      if (typeof payload.status === "number") detail.meta = { status: payload.status, ...(detail.meta ?? {}) };
      break;
    }
    case "task": {
      const prompt = firstString(args, ["description", "prompt", "task", "message", "query", "input"]);
      if (prompt) detail.content = cap(prompt, 2000);
      const output = (["result", "output", "summary"] as const).map(k => payload[k]).find((v): v is string => typeof v === "string" && !!v) ?? parsed.text;
      if (output && output !== prompt) detail.stdout = cap(output);
      break;
    }
    default: {
      if (parsed.text && !detail.error) detail.content = cap(parsed.text);
    }
  }
  return detail;
}

// ─── Sanitising for storage / transport ────────────────────────────────────

const MAX_DIFF_HUNKS_STORED = 10, MAX_DIFF_LINES_STORED = 320;

/** Redact secrets and bound every field so the detail is safe to persist and stream. */
export function sanitizeToolDetail(input: AgentToolDetail): AgentToolDetail {
  const s = (v: string | undefined, n: number) => v === undefined ? undefined : clipText(redactToolText(v), n);
  const out: AgentToolDetail = { kind: input.kind, title: s(input.title, 200) ?? input.title };
  out.target = s(input.target, 1024);
  out.command = s(input.command, 4000);
  out.content = s(input.content, MAX_CONTENT);
  out.stdout = s(input.stdout, MAX_CONTENT);
  out.stderr = s(input.stderr, MAX_CONTENT);
  out.error = s(input.error, 2000);
  if (typeof input.exitCode === "number") out.exitCode = input.exitCode;
  if (typeof input.durationMs === "number" && Number.isFinite(input.durationMs)) out.durationMs = Math.round(input.durationMs);
  if (Array.isArray(input.items)) out.items = input.items.slice(0, MAX_ITEMS).map(i => clipText(redactToolText(i), 400));
  if (input.range) out.range = { offset: input.range.offset, limit: input.range.limit };
  if (input.diff) {
    let hunks = input.diff.hunks.slice(0, MAX_DIFF_HUNKS_STORED);
    let total = hunks.reduce((n, h) => n + h.lines.length, 0);
    while (total > MAX_DIFF_LINES_STORED && hunks.length > 1) {
      hunks = hunks.slice(0, -1);
      total = hunks.reduce((n, h) => n + h.lines.length, 0);
    }
    out.diff = {
      hunks: hunks.map(h => ({ ...h, lines: h.lines.map(l => ({ ...l, text: clipText(redactToolText(l.text), 2000) })) })),
      linesAdded: input.diff.linesAdded,
      linesRemoved: input.diff.linesRemoved,
      ...(input.diff.truncated || hunks.length < input.diff.hunks.length ? { truncated: true } : {}),
      ...(input.diff.fragment ? { fragment: true } : {}),
      ...(input.diff.note ? { note: s(input.diff.note, 200) } : {}),
    };
  }
  if (input.meta) {
    out.meta = {};
    for (const [k, v] of Object.entries(input.meta).slice(0, 24)) {
      if (typeof v === "number" || typeof v === "boolean") out.meta[k] = v;
      else if (typeof v === "string") out.meta[k] = clipText(redactToolText(v), 200);
    }
  }
  return out;
}

/** True when a detail carries anything worth opening the card for. */
export function toolDetailHasBody(d: AgentToolDetail | undefined): boolean {
  return !!d && !!(d.diff?.hunks.length || d.content || d.stdout || d.stderr || d.error || d.items?.length || d.command);
}
