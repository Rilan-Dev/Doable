import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { publicToolInput, publicToolOutput, redactToolText } from "../tool-display.js";
import { sanitizeText } from "../tool-messages.js";
import { ChannelTokenRouter } from "../sse-mapper.js";
import {
  AgentRuntimeCapabilityError, type AgentRuntime, type AgentRuntimeEvent, type AgentSessionSpec,
  type AgentTurnOptions, type AgentTurnResult,
} from "./agent-runtime.js";

type ObjectValue = Record<string, unknown>;
export const objectValue = (value: unknown): ObjectValue =>
  value && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : {};
export const arrayValue = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const stringValue = (value: unknown): string => typeof value === "string" ? value : "";

/** This binding must come from trusted server configuration for one isolated workspace.
 * It is deliberately not accepted from a chat request or exposed to the browser. */
export interface RemoteAgentScope {
  projectId: string;
  userId: string;
  localDirectory: string;
  remoteDirectory: string;
  baseUrl: string;
  authHeaders: Record<string, string>;
  model?: string;
  agentProfile?: string;
  maxBudgetUsd?: number;
  allowInsecureLoopback?: boolean;
  fetch?: typeof fetch;
}

export type RemotePart = { key: string; text: string } | { key: string; event: AgentRuntimeEvent };
export interface RemoteSnapshot {
  parts: RemotePart[];
  revision: string;
  state: "running" | "paused" | "completed" | "failed" | "cancelled" | "unknown";
  approvals: Array<{ id: string; name: string }>;
  finishReason?: "budget_limit" | "step_limit";
  resumable?: boolean;
}

export function remoteToolPart(kind: "tool_call" | "tool_result", id: string, name: string, value: unknown): RemotePart {
  const input = kind === "tool_call" ? publicToolInput(value) : undefined;
  const output = kind === "tool_result" ? publicToolOutput(value) : undefined;
  return { key: kind + ":" + id, event: {
    type: kind, callId: id, name: redactToolText(name, 200),
    details: { ...(input ? { input } : {}), ...(output ? { output } : {}) },
  } };
}

/** Experimental transports are not registered for user selection. The hosting
 * service must enforce tenant isolation and exclusive session ownership. */
export abstract class ScopedRemoteRuntime implements AgentRuntime {
  abstract readonly kind: string;
  abstract readonly capabilities: AgentRuntime["capabilities"];
  private readonly base: URL;
  private readonly active = new Set<string>();
  private readonly checkpoints = new Map<string, string>();

  constructor(protected readonly scope: RemoteAgentScope) {
    this.base = new URL(scope.baseUrl);
    const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(this.base.hostname);
    if ((this.base.protocol !== "https:" && !(scope.allowInsecureLoopback && loopback && this.base.protocol === "http:")) ||
      this.base.username || this.base.password || this.base.search || this.base.hash ||
      !scope.projectId || !scope.userId || !scope.remoteDirectory || !Object.keys(scope.authHeaders).length) {
      throw new Error("A trusted, authenticated, isolated agent endpoint is required.");
    }
    if (!this.base.pathname.endsWith("/")) this.base.pathname += "/";
  }

  protected async request(path: string, method = "GET", body?: unknown): Promise<ObjectValue> {
    // Only adapter-owned paths may be passed here. Never follow redirects with credentials.
    if (!path.startsWith("/api/") || path.includes("..")) throw new Error("Invalid agent route.");
    const url = new URL(path.slice(1), this.base);
    const response = await (this.scope.fetch ?? fetch)(url, {
      method, redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { ...this.scope.authHeaders, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error("Agent server request failed (" + response.status + ").");
    if (!response.body) return {};
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 16 * 1024 * 1024) throw new Error("Agent server response exceeds the size limit.");
        chunks.push(chunk.value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (!size) return {};
    return objectValue(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  }

  protected validateSpec(spec: AgentSessionSpec) {
    if (spec.projectId !== this.scope.projectId || spec.userId !== this.scope.userId ||
      spec.workingDirectory !== this.scope.localDirectory) throw new Error("Agent workspace access denied.");
    if (spec.systemPrompt || (spec.model && spec.model !== this.scope.model)) {
      throw new AgentRuntimeCapabilityError("unconfigured model or system prompt overrides");
    }
  }
  protected abstract createRemote(spec: AgentSessionSpec): Promise<string>;
  protected abstract verifyRemote(id: string): Promise<void>;
  protected abstract snapshot(id: string): Promise<RemoteSnapshot>;
  protected abstract startRemote(id: string, prompt: string): Promise<void>;
  protected abstract stopRemote(id: string): Promise<void>;
  protected abstract pauseRemote(id: string): Promise<void>;
  protected abstract answerRemote(id: string, requestId: string, approve: boolean): Promise<void>;
  protected async continueRemote(_id: string): Promise<void> {
    throw new AgentRuntimeCapabilityError("continuing an idle execution");
  }

  protected approvalToken(session: string, request: string): string {
    return Buffer.from(JSON.stringify([session, request])).toString("base64url");
  }
  protected decodeApproval(token: string): [string, string] {
    if (token.length > 2048) throw new Error("Invalid approval.");
    const parsed: unknown = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 2 || !parsed.every(x => typeof x === "string" && x.length > 0 && x.length <= 512)) {
      throw new Error("Invalid approval.");
    }
    return parsed as [string, string];
  }
  private checkId(id: string) {
    if (!/^[a-zA-Z0-9_-]{1,512}$/.test(id)) throw new Error("Invalid agent session ID.");
  }
  async startSession(spec: AgentSessionSpec) {
    this.validateSpec(spec);
    const id = await this.createRemote(spec);
    this.checkId(id);
    await this.verifyRemote(id);
    return id;
  }
  async resumeSession(id: string, spec: AgentSessionSpec) {
    this.validateSpec(spec);
    this.checkId(id);
    await this.verifyRemote(id);
    return id;
  }

  async sendMessage(id: string, prompt: string, options: AgentTurnOptions = {}): Promise<AgentTurnResult> {
    this.checkId(id);
    if (options.attachments?.length) throw new AgentRuntimeCapabilityError("local file attachments");
    if (options.maxSteps !== undefined) throw new AgentRuntimeCapabilityError("client-side step limits");
    if (options.signal?.aborted) return { reason: "cancelled" };
    if (this.active.has(id)) throw new Error("This agent session already has an active request.");
    this.active.add(id);
    try {
      await this.verifyRemote(id);
      const initial = await this.snapshot(id);
      if (initial.state === "running" || initial.state === "paused") throw new Error("The agent session is already active.");
      const projection = new RemoteProjection();
      projection.seed(initial.parts);
      // A failed POST has an ambiguous outcome. Never automatically resend it.
      await this.startRemote(id, prompt);
      return await this.observe(id, initial.revision, projection, options);
    } finally { this.active.delete(id); }
  }

  async resumeTurn(id: string, options: AgentTurnOptions = {}): Promise<AgentTurnResult> {
    this.checkId(id);
    if (options.attachments?.length || options.maxSteps !== undefined) throw new AgentRuntimeCapabilityError("client-side turn options");
    if (options.signal?.aborted) return { reason: "cancelled" };
    if (this.active.has(id)) throw new Error("This agent session already has an active request.");
    this.active.add(id);
    try {
      await this.verifyRemote(id);
      const current = await this.snapshot(id);
      const projection = new RemoteProjection();
      const cursor = options.resumeCursor ?? this.checkpoints.get(id);
      if (!cursor) throw new Error("A saved agent checkpoint is required to resume.");
      projection.restore(current.parts, cursor, [this.scope.projectId, this.scope.userId, id]);
      this.checkpoints.delete(id);
      if (current.resumable) await this.continueRemote(id);
      else if (current.state === "unknown") throw new Error("No resumable agent execution is available.");
      return await this.observe(id, "", projection, options);
    } finally { this.active.delete(id); }
  }

  private async observe(id: string, revision: string, projection: RemoteProjection, options: AgentTurnOptions) {
    const deadline = Date.now() + 180_000;
    let running = false, failures = 0;
    while (Date.now() < deadline) {
      if (options.signal?.aborted) { await this.stopRemote(id); return { reason: "cancelled" as const }; }
      let current: RemoteSnapshot;
      try { current = await this.snapshot(id); failures = 0; }
      catch (error) {
        if (++failures >= 3) {
          try { await this.stopRemote(id); } catch {
            throw new Error("Agent connection was lost and the execution outcome is unknown.");
          }
          throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 500));
        continue;
      }
      for (const event of projection.push(current.parts)) options.onEvent?.(event);
      if (current.state === "running") running = true;
      if (current.state === "paused" && current.approvals.length) {
        for (const approval of current.approvals) options.onEvent?.({
          type: "approval_required", id: this.approvalToken(id, approval.id), toolName: redactToolText(approval.name, 200),
        });
        for (const event of projection.finish()) options.onEvent?.(event);
        const cursor = projection.checkpoint([this.scope.projectId, this.scope.userId, id]);
        this.checkpoints.set(id, cursor);
        return { reason: "approval_required" as const, cursor };
      }
      if ((running || current.revision !== revision) && ["completed", "failed", "cancelled"].includes(current.state)) {
        for (const event of projection.finish()) options.onEvent?.(event);
        return { reason: current.finishReason ?? current.state as "completed" | "failed" | "cancelled" };
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    await this.stopRemote(id);
    return { reason: "timeout" as const };
  }

  async pause(id: string) {
    this.checkId(id); await this.verifyRemote(id);
    if (!this.capabilities.pause) throw new AgentRuntimeCapabilityError("pause");
    await this.pauseRemote(id);
  }
  async cancel(id: string) { this.checkId(id); await this.verifyRemote(id); await this.stopRemote(id); }
  async decideApproval(token: string, approve: boolean) {
    const [id, request] = this.decodeApproval(token);
    this.checkId(id); await this.verifyRemote(id);
    const current = await this.snapshot(id);
    if (current.state !== "paused" || !current.approvals.some(item => item.id === request)) {
      throw new Error("The approval is no longer pending.");
    }
    await this.answerRemote(id, request, approve);
  }
  async replayHistory(id: string) {
    this.checkId(id); await this.verifyRemote(id);
    const projection = new RemoteProjection();
    return [...projection.push((await this.snapshot(id)).parts), ...projection.finish()];
  }
  async inspectStatus(id: string): Promise<"idle" | "running" | "paused" | "unknown"> {
    this.checkId(id); await this.verifyRemote(id);
    const state = (await this.snapshot(id)).state;
    return state === "running" || state === "paused" || state === "unknown" ? state : "idle";
  }
  async closeSession(id: string) {
    this.checkId(id); await this.verifyRemote(id);
    this.checkpoints.delete(id);
    // Detach only. Deleting a remote conversation would destroy durable history.
  }
}

class RemoteProjection {
  private readonly seen = new Map<string, string>();
  private readonly channels = new Map<string, ChannelTokenRouter>();
  seed(parts: RemotePart[]) { this.push(parts); this.finish(); }
  checkpoint(scope: string[]): string {
    const entries = [...this.seen].map(([key, value]) => this.channels.has(key)
      ? [key, value.length, createHash("sha256").update(value).digest("hex")]
      : [key]);
    const cursor = Buffer.from(JSON.stringify({ scope, entries })).toString("base64url");
    if (cursor.length > 512_000) throw new Error("Agent checkpoint exceeds the replay limit.");
    return cursor;
  }
  restore(parts: RemotePart[], cursor: string, scope: string[]) {
    if (cursor.length > 512_000) throw new Error("Invalid agent checkpoint.");
    let value: { scope?: unknown; entries?: unknown };
    try { value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); }
    catch { throw new Error("Invalid agent checkpoint."); }
    if (!value || JSON.stringify(value.scope) !== JSON.stringify(scope) || !Array.isArray(value.entries)) {
      throw new Error("Invalid agent checkpoint scope.");
    }
    const byKey = new Map(parts.map(part => [part.key, part]));
    for (const entry of value.entries) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string") throw new Error("Invalid agent checkpoint.");
      const part = byKey.get(entry[0]);
      if (!part) throw new Error("Remote transcript changed during the pause.");
      if ("text" in part) {
        const length = entry[1];
        if (!Number.isSafeInteger(length) || length < 0 || length > part.text.length) throw new Error("Invalid agent checkpoint.");
        const text = part.text.slice(0, length);
        if (createHash("sha256").update(text).digest("hex") !== entry[2]) throw new Error("Remote transcript changed during the pause.");
        this.push([{ key: part.key, text }]);
      } else {
        if (entry.length !== 1) throw new Error("Invalid agent checkpoint.");
        this.push([part]);
      }
    }
    this.finish();
  }
  push(parts: RemotePart[]): AgentRuntimeEvent[] {
    const events: AgentRuntimeEvent[] = [];
    for (const part of parts) {
      if ("text" in part) {
        const previous = this.seen.get(part.key) ?? "";
        if (!part.text.startsWith(previous)) throw new Error("Remote transcript changed during streaming.");
        const router = this.channels.get(part.key) ?? new ChannelTokenRouter();
        this.channels.set(part.key, router);
        const chunks = router.process(part.text.slice(previous.length));
        this.seen.set(part.key, part.text);
        for (const chunk of chunks) {
          const text = chunk.type === "text" ? sanitizeText(chunk.content) : "";
          if (text) events.push({ type: "text", text });
        }
      } else if (!this.seen.has(part.key)) {
        this.seen.set(part.key, "seen");
        events.push(part.event);
      }
    }
    return events;
  }
  finish(): AgentRuntimeEvent[] {
    const events: AgentRuntimeEvent[] = [];
    for (const router of this.channels.values()) for (const chunk of router.flush()) {
      const text = chunk.type === "text" ? sanitizeText(chunk.content) : "";
      if (text) events.push({ type: "text", text });
    }
    return events;
  }
}
