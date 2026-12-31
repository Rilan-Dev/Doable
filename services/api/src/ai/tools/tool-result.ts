import type { AgentToolDetail } from "@orbin/shared/types/tool-detail";
import { stashToolDetail } from "./detail-stash.js";

/**
 * Wrap a tool's model-facing payload and attach a structured display detail
 * for the chat timeline.
 *
 * The model sees exactly what it saw before — `JSON.stringify(payload)` — so
 * prompts and transcript sizes are unchanged. The detail (diff, output, real
 * error, …) travels out of band: in `toolTelemetry` when the runtime forwards
 * it, and otherwise through the per-call stash keyed by toolCallId.
 */
/** Shape the Copilot SDK accepts from a tool handler (see ToolResultObject in the SDK types). */
export type ToolResultPayload = {
  textResultForLlm: string;
  resultType: "success" | "failure";
  error?: string;
  toolTelemetry?: Record<string, unknown>;
};

export function toolResult(
  payload: Record<string, unknown>,
  options: { toolCallId?: string; detail?: AgentToolDetail } = {},
): ToolResultPayload {
  const failed = payload.success === false;
  stashToolDetail(options.toolCallId, options.detail);
  return {
    textResultForLlm: JSON.stringify(payload),
    resultType: failed ? "failure" : "success",
    ...(failed ? { error: String(payload.error ?? payload.message ?? "Tool call failed") } : {}),
    ...(options.detail ? { toolTelemetry: { detail: options.detail } } : {}),
  };
}
