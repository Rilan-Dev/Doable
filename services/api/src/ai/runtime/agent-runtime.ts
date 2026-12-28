/** Provider-independent lifecycle exposed to the Orbin agent harness. */
export type AgentFinishReason =
  | "completed" | "cancelled" | "timeout" | "failed"
  | "approval_required" | "user_input_required" | "budget_limit" | "step_limit";

export interface AgentSessionSpec {
  projectId: string;
  userId: string;
  workingDirectory: string;
  model?: string;
  systemPrompt?: string;
}

export type AgentRuntimeEvent =
  | { type: "text"; text: string }
  | { type: "tool_call" | "tool_result"; name: string; callId?: string; details?: Record<string, unknown> }
  | { type: "approval_required"; id: string; toolName: string }
  | { type: "status"; message: string }
  | { type: "error"; message: string };

export interface AgentTurnOptions {
  attachments?: Array<{ type: "file"; path: string; displayName?: string }>;
  signal?: AbortSignal;
  maxSteps?: number;
  onEvent?: (event: AgentRuntimeEvent) => void;
}

export class AgentRuntimeLimitError extends Error {
  constructor(message = "The agent reached its step limit. Continue with a new request after reviewing the current state.") {
    super(message);
    this.name = "AgentRuntimeLimitError";
  }
}

export interface AgentRuntime {
  readonly kind: string;
  readonly capabilities: { pause: boolean; approvals: boolean; history: boolean };
  startSession(spec: AgentSessionSpec): Promise<string>;
  resumeSession(sessionId: string, spec: AgentSessionSpec): Promise<string>;
  sendMessage(sessionId: string, prompt: string, options?: AgentTurnOptions): Promise<{ reason: AgentFinishReason }>;
  /** Attach to an existing execution without submitting a new user message. */
  resumeTurn?(sessionId: string, options?: AgentTurnOptions): Promise<{ reason: AgentFinishReason }>;
  pause(sessionId: string): Promise<void>;
  cancel(sessionId: string): Promise<void>;
  decideApproval(approvalId: string, approve: boolean): Promise<void>;
  replayHistory(sessionId: string): Promise<AgentRuntimeEvent[]>;
  inspectStatus(sessionId: string): Promise<"idle" | "running" | "paused" | "unknown">;
  closeSession(sessionId: string): Promise<void>;
}

export class AgentRuntimeTimeoutError extends Error {
  constructor(message = "AI timed out waiting for a response.") {
    super(message);
    this.name = "AgentRuntimeTimeoutError";
  }
}

export class AgentRuntimeCapabilityError extends Error {
  constructor(capability: string) {
    super(`This runtime does not support ${capability}.`);
    this.name = "AgentRuntimeCapabilityError";
  }
}
