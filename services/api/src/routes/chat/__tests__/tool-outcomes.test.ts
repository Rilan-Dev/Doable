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
