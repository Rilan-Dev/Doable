import test from "node:test";
import assert from "node:assert/strict";
import { canRetryLostSession } from "../session-retry.js";

const clean = { assistantContent: "", hadToolCalls: false, sawToolDelta: false, assistantToolCalls: [] };
test("only a session lost before any visible progress or tool activity can be recreated", () => {
  assert.equal(canRetryLostSession(new Error("Session abc not found"), clean), true);
  assert.equal(canRetryLostSession(new Error("CopilotEngine not started. Call start() first."), clean), true);
  assert.equal(canRetryLostSession(new Error("File not found"), clean), false);
  assert.equal(canRetryLostSession(new Error("Session abc not found"), { ...clean, hadToolCalls: true }), false);
  assert.equal(canRetryLostSession(new Error("Session abc not found"), { ...clean, assistantContent: "done" }), false);
  assert.equal(canRetryLostSession(new Error("Session abc not found"), { ...clean, sawToolDelta: true }), false);
  assert.equal(canRetryLostSession(new Error("Session abc not found"), { ...clean, assistantToolCalls: [{}] }), false);
});
