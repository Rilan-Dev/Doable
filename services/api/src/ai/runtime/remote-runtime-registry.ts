import type { AgentRuntime } from "./agent-runtime.js";
import { OpenCodeRuntime } from "./opencode-runtime.js";
import { OpenHandsRuntime } from "./openhands-runtime.js";
import type { RemoteAgentScope } from "./scoped-remote-runtime.js";

type RemoteKind = "opencode" | "openhands";

// Set a revision only after the isolated live-runtime release gate passes.
// Environment flags alone must never enable an unverified runtime.
const verifiedRevisions: Record<RemoteKind, string | null> = {
  opencode: null,
  openhands: null,
};

export function remoteRuntimeAvailable(kind: RemoteKind, enabled: boolean): boolean {
  return enabled && !!verifiedRevisions[kind];
}

export function createRemoteRuntime(kind: RemoteKind, scope: RemoteAgentScope, enabled: boolean): AgentRuntime {
  if (!remoteRuntimeAvailable(kind, enabled)) throw new Error("This agent runtime is unavailable pending isolated verification.");
  return kind === "opencode" ? new OpenCodeRuntime(scope) : new OpenHandsRuntime(scope);
}
