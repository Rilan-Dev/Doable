/** States exposed for a persisted agent turn. */
export type AgentTurnStatus =
  | "running"
  | "awaiting_approval"
  | "completed"
  | "cancelled"
  | "timed_out"
  | "blocked"
  | "failed";

export const TERMINAL_AGENT_STATUSES: ReadonlySet<AgentTurnStatus> = new Set([
  "completed", "cancelled", "timed_out", "blocked", "failed",
]);

export function canTransitionAgentTurn(from: AgentTurnStatus, to: AgentTurnStatus): boolean {
  if (from === to) return true;
  if (TERMINAL_AGENT_STATUSES.has(from)) return false;
  if (from === "awaiting_approval") return to === "running" || TERMINAL_AGENT_STATUSES.has(to);
  return to === "awaiting_approval" || TERMINAL_AGENT_STATUSES.has(to);
}
