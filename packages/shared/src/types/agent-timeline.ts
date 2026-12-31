import type { AgentToolDetail } from "./tool-detail";

/** Public, replayable chat parts. Provider metadata is excluded. */
export type AgentTimelinePart =
  | { seq: number; at: number; type: "text"; data: string }
  | { seq: number; at: number; type: "tool_call" | "tool_result"; data: {
      name: string; toolCallId?: string; path?: string; success?: boolean;
      friendlyMessage?: string; linesAdded?: number; linesRemoved?: number;
      previewInput?: string; previewOutput?: string;
      /** Structured description of what the tool did (see tool-detail.ts). */
      detail?: AgentToolDetail;
      /** Real failure reason, verbatim from the tool runtime. */
      error?: string;
      durationMs?: number;
    } }
  | { seq: number; at: number; type: "user_input_request"; data: {
      requestId: string; prompt: string; kind?: string;
      choices?: { label: string; value: string }[]; allowFreeform: boolean;
    } }
  | { seq: number; at: number; type: "approval_request"; data: AgentApproval };

export type AgentApprovalStatus = "pending" | "approved" | "denied" | "executing" |
  "completed" | "failed" | "uncertain" | "expired";

export interface AgentApproval {
  id: string;
  toolName: string;
  status: AgentApprovalStatus;
  needsContinuation: boolean;
  deliveryPending?: boolean;
}


/** Remove ANSI escapes and mask common credential formats in any tool text. */
export function redactToolText(text: string): string {
  return text.slice(0, 12000)
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[redacted]")
    .replace(/(--(?:password|passwd|token|api[_-]?key|secret)\s+)(?:"[^"\n]*"|'[^'\n]*'|[^\s]+)/gi, "$1[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})\b/g, "[redacted]")
    .replace(/(https?:\/\/|postgres(?:ql)?:\/\/|mysql:\/\/)([^/\s:@]+):([^@\s/]+)@/gi, "$1[redacted]@")
    .replace(/([\w-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|authorization|credential|cookie|database[_-]?url)[\w-]*["']?\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,;}\]]+)/gi,
      (_match, prefix: string, raw: string) => prefix + (raw[0] === '"' ? '"[redacted]"' : raw[0] === "'" ? "'[redacted]'" : "[redacted]"));
}

/** Bound tool previews and mask common credential formats before displaying or storing them. */
export function formatToolPreview(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const sensitive = /(?:password|passwd|secret|token|api.?key|private.?key|authorization|credential|cookie|database.?url|connection.?string|^env$|^headers$)/i;
  const redact = redactToolText;
  const seen = new WeakSet<object>();
  const clean = (v: unknown, depth: number): unknown => {
    if (typeof v === "string") return redact(v).slice(0, 6000);
    if (v === null || typeof v === "number" || typeof v === "boolean") return v;
    if (typeof v !== "object") return String(v);
    if (depth >= 5 || seen.has(v)) return "[omitted]";
    seen.add(v);
    if (Array.isArray(v)) return v.slice(0, 40).map(item => clean(item, depth + 1));
    return Object.fromEntries(Object.entries(v).slice(0, 60).map(([key, item]) =>
      [key, sensitive.test(key) ? "[redacted]" : clean(item, depth + 1)]));
  };
  try {
    const result = typeof value === "string" ? redact(value) : JSON.stringify(clean(value, 0), null, 2);
    if (!result) return undefined;
    return result.length > 8000 ? result.slice(0, 8000) + "\n[preview truncated]" : result;
  } catch { return undefined; }
}
