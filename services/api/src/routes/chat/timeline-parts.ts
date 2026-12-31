import { formatToolPreview, type AgentTimelinePart } from "@orbin/shared/types/agent-timeline";
import { sanitizeToolDetail, toolDetailHasBody, type AgentToolDetail } from "@orbin/shared/types/tool-detail";

function shortString(value: unknown, max = 1024): string | undefined {
  return typeof value === "string" && value.length ? value.slice(0, max) : undefined;
}

/** Keep only information that is safe to display in chat history. */
export function publicTimelinePart(
  type: string, data: unknown, seq: number, at: number,
): AgentTimelinePart | undefined {
  if ((type === "text_delta" || type === "thinking_to_text") && typeof data === "string" && data) {
    return { seq, at, type: "text", data };
  }
  if (!data || typeof data !== "object") return undefined;
  const d = data as Record<string, unknown>;
  // SDK execution events carry call IDs. Progress hooks duplicate them.
  if (d.timelineProgressOnly === true) return undefined;
  if (type === "tool_call" || type === "tool_result") {
    const name = shortString(d.name, 200);
    if (!name) return undefined;
    const previewInput = formatToolPreview(d.previewInput ?? d.arguments ?? d.args ?? d.input);
    const detail = d.detail && typeof d.detail === "object" && typeof (d.detail as { kind?: unknown }).kind === "string"
      ? sanitizeToolDetail(d.detail as AgentToolDetail)
      : undefined;
    // The structured detail already carries the output; skip the raw preview
    // duplicate so long agent turns do not double their persisted size.
    const previewOutput = toolDetailHasBody(detail) ? undefined : formatToolPreview(d.previewOutput);
    const durationMs = typeof d.durationMs === "number" && Number.isFinite(d.durationMs) ? Math.round(d.durationMs) : undefined;
    return { seq, at, type, data: {
      name,
      ...(previewInput ? { previewInput } : {}),
      ...(previewOutput ? { previewOutput } : {}),
      ...(shortString(d.toolCallId, 200) ? { toolCallId: shortString(d.toolCallId, 200) } : {}),
      ...(shortString(d.path) ? { path: shortString(d.path) } : {}),
      ...(typeof d.success === "boolean" ? { success: d.success } : {}),
      ...(shortString(d.friendlyMessage, 500) ? { friendlyMessage: shortString(d.friendlyMessage, 500) } : {}),
      ...(Number.isFinite(d.linesAdded) ? { linesAdded: d.linesAdded as number } : {}),
      ...(Number.isFinite(d.linesRemoved) ? { linesRemoved: d.linesRemoved as number } : {}),
      ...(detail ? { detail } : {}),
      ...(shortString(d.error, 2000) ? { error: shortString(d.error, 2000) } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
    } };
  }
  if (type === "user_input_request") {
    const requestId = shortString(d.requestId, 200);
    const prompt = shortString(d.prompt, 4000);
    if (!requestId || !prompt) return undefined;
    const choices = Array.isArray(d.choices) ? d.choices.slice(0, 50).flatMap((choice: unknown) => {
      if (!choice || typeof choice !== "object") return [];
      const c = choice as Record<string, unknown>;
      const label = shortString(c.label, 500), value = shortString(c.value, 500);
      return label && value ? [{ label, value }] : [];
    }) : undefined;
    return { seq, at, type, data: {
      requestId, prompt, kind: shortString(d.kind, 100),
      choices, allowFreeform: d.allowFreeform === true,
    } };
  }
  if (type === "approval_request") {
    const id = shortString(d.id, 200), toolName = shortString(d.toolName, 200);
    if (!id || !toolName) return undefined;
    return { seq, at, type, data: { id, toolName, status: "pending", needsContinuation: false } };
  }
  return undefined;
}

/** Join adjacent text across storage batches without moving tool events. */
export function appendTimelineParts(target: AgentTimelinePart[], incoming: readonly AgentTimelinePart[]): void {
  for (const part of incoming) {
    const last = target[target.length - 1];
    if (last?.type === "text" && part.type === "text") {
      target[target.length - 1] = { ...last, data: last.data + part.data };
    } else {
      target.push(part);
    }
  }
}

export interface TimelineBatch {
  firstSeq: number;
  lastSeq: number;
  parts: AgentTimelinePart[];
}

/** Serializes writes and batches adjacent token deltas without losing event order. */
export class TimelineWriter {
  private seq = 0;
  private pending: AgentTimelinePart[] = [];
  private waiters: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private chain: Promise<void> = Promise.resolve();
  private failure: unknown;

  constructor(private readonly persist: (batch: TimelineBatch) => Promise<void>) {}

  append(type: string, data: unknown): Promise<void> {
    if (this.failure) return Promise.resolve();
    const part = publicTimelinePart(type, data, this.seq + 1, Date.now());
    if (!part) return Promise.resolve();
    this.seq++;
    this.pending.push(part);
    const done = new Promise<void>((resolve) => this.waiters.push(resolve));
    if (!this.timer) this.timer = setTimeout(() => { void this.flush(); }, 25);
    return done;
  }

  private flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.pending.length) return this.chain;
    const pending = this.pending.splice(0);
    const waiters = this.waiters.splice(0);
    const parts: AgentTimelinePart[] = [];
    appendTimelineParts(parts, pending);
    const batch = { firstSeq: pending[0]!.seq, lastSeq: pending[pending.length - 1]!.seq, parts };
    this.chain = this.chain.then(async () => {
      if (!this.failure) await this.persist(batch);
    }).catch((error: unknown) => {
      this.failure = error || new Error("Timeline persistence failed");
      console.warn("[Chat] Timeline persistence failed", error instanceof Error ? error.message : "unknown error");
    }).then(() => { for (const resolve of waiters) resolve(); });
    return this.chain;
  }

  async finish(): Promise<boolean> {
    await this.flush();
    return !this.failure;
  }
}
