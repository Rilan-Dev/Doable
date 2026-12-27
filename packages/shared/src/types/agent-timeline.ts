/** Public, replayable chat parts. Private provider metadata is excluded. */
export type AgentTimelinePart =
  | { seq: number; endSeq?: number; at: number; type: "text"; data: string }
  | { seq: number; at: number; type: "tool_call" | "tool_result"; data: {
      name: string; toolCallId?: string; path?: string; success?: boolean;
      friendlyMessage?: string; linesAdded?: number; linesRemoved?: number;
      input?: Record<string, unknown>; output?: string; serverName?: string;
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
