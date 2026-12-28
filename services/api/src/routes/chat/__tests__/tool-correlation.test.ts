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

test("duplicate SDK start and completion events do not duplicate tool activity", () => {
  const state = createInitialState();
  let starts = 0;
  const record = () => { starts++; };
  const start = { type: "tool.execution_start", data: { toolName: "read_file", toolCallId: "a" } };
  const end = { type: "tool.execution_complete", data: { toolCallId: "a", success: true } };
  assert.equal(recordToolEventForTrace(state, start, record).duplicate, undefined);
  assert.equal(recordToolEventForTrace(state, { ...start, type: "tool.running" }, record).duplicate, true);
  recordToolEventForTrace(state, end, record);
  assert.equal(recordToolEventForTrace(state, end, record).duplicate, true);
  assert.equal(starts, 1);
});
