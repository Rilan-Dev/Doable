import type { SessionEvent } from "@github/copilot-sdk";
import type { CopilotSessionConfig } from "../engine-types.js";
import type { CopilotEngine } from "../providers/copilot-engine.js";
import {
  AgentRuntimeCapabilityError, AgentRuntimeLimitError, AgentRuntimeTimeoutError,
  type AgentFinishReason, type AgentRuntime, type AgentSessionSpec, type AgentTurnOptions,
} from "./agent-runtime.js";
import { NativeEventProjection } from "./native-events.js";

export type NativeEnginePort = Pick<CopilotEngine,
  "createSession" | "resumeSession" | "sendMessage" | "abortSession" | "disconnectSession" | "getSessionMessages">;

interface NativeRuntimeBindings {
  /** Supplies the server-authorized tools, provider and permission handler. */
  sessionConfig?: (spec: AgentSessionSpec) => CopilotSessionConfig;
  /** Internal bridge for the existing Orbin chat pipeline. Never sent to clients. */
  onNativeEvent?: (event: SessionEvent) => void;
  /** Bound to the authenticated project and user by the caller. */
  decideApproval?: (id: string, approve: boolean) => Promise<void>;
}

/** Run every chat, recovery and preview-fix turn through the same step limit.
 * The existing chat pipeline still owns public event persistence and rendering. */
export async function sendBoundedNativeTurn(
  engine: NativeEnginePort,
  sessionId: string,
  prompt: string,
  attachments: AgentTurnOptions["attachments"],
  onNativeEvent: (event: SessionEvent) => void,
  maxSteps = 80,
): Promise<void> {
  const runtime = new NativeOrbinRuntime(engine, { onNativeEvent });
  const result = await runtime.sendMessage(sessionId, prompt, { attachments, maxSteps });
  if (result.reason === "timeout") throw new AgentRuntimeTimeoutError();
  if (result.reason === "step_limit") throw new AgentRuntimeLimitError();
  if (result.reason === "failed") throw new Error("The AI provider session failed. Please retry or check the provider configuration.");
}

export class NativeOrbinRuntime implements AgentRuntime {
  readonly kind = "orbin-native";
  readonly capabilities: AgentRuntime["capabilities"];
  private readonly status = new Map<string, "idle" | "running" | "paused" | "unknown">();

  constructor(private readonly engine: NativeEnginePort, private readonly bindings: NativeRuntimeBindings = {}) {
    this.capabilities = { pause: false, approvals: !!bindings.decideApproval, history: true };
  }

  private config(spec: AgentSessionSpec): CopilotSessionConfig {
    if (!this.bindings.sessionConfig) throw new AgentRuntimeCapabilityError("session configuration");
    const config = this.bindings.sessionConfig(spec);
    if (!config.onPermissionRequest) throw new Error("An explicit agent permission handler is required.");
    return { ...config, projectId: spec.projectId, userId: spec.userId };
  }

  async startSession(spec: AgentSessionSpec): Promise<string> {
    const id = await this.engine.createSession(this.config(spec));
    this.status.set(id, "idle");
    return id;
  }

  async resumeSession(id: string, spec: AgentSessionSpec): Promise<string> {
    const resumed = await this.engine.resumeSession(id, this.config(spec));
    this.status.set(resumed, "idle");
    return resumed;
  }

  async sendMessage(id: string, prompt: string, options: AgentTurnOptions = {}): Promise<{ reason: AgentFinishReason }> {
    if (options.signal?.aborted) return { reason: "cancelled" };
    if (options.maxSteps !== undefined && (!Number.isSafeInteger(options.maxSteps) || options.maxSteps < 1)) {
      throw new Error("The agent step limit must be a positive integer.");
    }
    const projection = options.onEvent ? new NativeEventProjection() : undefined;
    let reason: AgentFinishReason = "completed";
    let steps = 0;
    const maxSteps = options.maxSteps === undefined ? Infinity : Math.max(1, Math.floor(options.maxSteps));
    const abort = () => { reason = "cancelled"; void this.cancel(id).catch(() => {}); };
    options.signal?.addEventListener("abort", abort, { once: true });
    this.status.set(id, "running");
    try {
      await this.engine.sendMessage(id, prompt, options.attachments, event => {
        if (reason === "cancelled" || reason === "step_limit") return;
        const raw = event as unknown as Record<string, unknown>;
        if (raw.type === "assistant.turn_start" && ++steps > maxSteps) {
          reason = "step_limit";
          void this.cancel(id).catch(() => {});
          return;
        }
        if (raw.type === "session.error") {
          const data = raw.data as Record<string, unknown> | undefined;
          reason = /timed? ?out/i.test(String(data?.message ?? "")) ? "timeout" : "failed";
        }
        this.bindings.onNativeEvent?.(event);
        if (projection) for (const part of projection.push(raw)) options.onEvent?.(part);
      });
      if (projection) for (const part of projection.finish()) options.onEvent?.(part);
      return { reason };
    } catch (error) {
      if (error instanceof AgentRuntimeTimeoutError) return { reason: "timeout" };
      throw error;
    } finally {
      options.signal?.removeEventListener("abort", abort);
      this.status.set(id, "idle");
    }
  }

  async pause(_id: string): Promise<void> {
    // The native SDK can wait at an approval, but has no general resumable pause.
    throw new AgentRuntimeCapabilityError("pausing a running turn");
  }

  async cancel(id: string): Promise<void> {
    await this.engine.abortSession(id);
    this.status.set(id, "idle");
  }

  async decideApproval(id: string, approve: boolean): Promise<void> {
    if (!this.bindings.decideApproval) throw new AgentRuntimeCapabilityError("approval decisions");
    await this.bindings.decideApproval(id, approve);
  }

  async replayHistory(id: string) {
    const projection = new NativeEventProjection();
    const events = await this.engine.getSessionMessages(id);
    return [...events.flatMap(event => projection.push(event as unknown as Record<string, unknown>)), ...projection.finish()];
  }

  async inspectStatus(id: string) { return this.status.get(id) ?? "unknown"; }

  async closeSession(id: string): Promise<void> {
    await this.engine.disconnectSession(id);
    this.status.delete(id);
  }
}
