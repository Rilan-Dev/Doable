import test from "node:test";
import assert from "node:assert/strict";
import { mapEventToSSE } from "../../../ai/sse-mapper.js";
import { recordToolEventForTrace } from "../tool-event-bookkeeping.js";
import { createInitialState } from "../types.js";

test("concurrent MCP calls retain their identity when results arrive out of order", () => {
  const state = createInitialState();
  const calls: Array<{ name?: string; toolCallId?: string; result?: unknown }> = [];
  state.assistantToolCalls = calls;
  const record = (name?: string, _args?: unknown, toolCallId?: string) => { calls.push({ name, toolCallId }); };
  recordToolEventForTrace(state, { type: "external_tool.requested", data: { toolName: "mcp_search", toolCallId: "a" } }, record);
  recordToolEventForTrace(state, { type: "external_tool.requested", data: { toolName: "mcp_search", toolCallId: "b" } }, record);
  const result = { type: "external_tool.completed", data: { toolCallId: "b", success: true } };
  const outcome = recordToolEventForTrace(state, result, record);
  assert.equal(outcome.toolName, "mcp_search");
  assert.equal(calls[0]?.result, undefined);
  assert.equal((calls[1]?.result as { success?: boolean } | undefined)?.success, true);
  assert.equal(mapEventToSSE(result)?.type, "tool_result");
});
