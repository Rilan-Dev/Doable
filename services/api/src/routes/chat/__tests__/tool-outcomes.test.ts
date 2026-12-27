import test from "node:test";
import assert from "node:assert/strict";
import { attachToolOutcome } from "../tool-event-bookkeeping.js";
import { buildToolActionsFromCalls } from "../../../ai/tool-messages.js";
import type { ChatStreamState } from "../types.js";

test("persists ordered tool outcomes and failed status in history", () => {
  const state = { assistantToolCalls: [
    { name: "read_file", arguments: { path: "app/page.tsx" } },
    { name: "edit_file", arguments: { path: "app/page.tsx" } },
  ] } as unknown as ChatStreamState;
  attachToolOutcome(state, "read_file", { success: true });
  attachToolOutcome(state, "edit_file", { result: { resultType: "success", textResultForLlm: '{"success":false}' } });
  const actions = buildToolActionsFromCalls(state.assistantToolCalls, "message");
  assert.deepEqual(actions.map(a => a.status), ["completed", "failed"]);
  assert.equal((actions[1]?.result as { success: boolean }).success, false);
});

test("correlates concurrent calls of the same tool by SDK call ID", () => {
  const calls = [
    { name: "edit_file", toolCallId: "first" },
    { name: "edit_file", toolCallId: "second" },
  ];
  const state = { assistantToolCalls: calls } as unknown as ChatStreamState;
  attachToolOutcome(state, "edit_file", { toolCallId: "first", success: false });
  attachToolOutcome(state, "edit_file", { toolCallId: "second", success: true });
  const actions = buildToolActionsFromCalls(state.assistantToolCalls, "message");
  assert.deepEqual(actions.map(a => a.status), ["failed", "completed"]);
});
