import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_REASONING_EFFORT, isReasoningEffort, REASONING_EFFORTS } from "@orbin/shared/types/reasoning";
import { CopilotEngine } from "../providers/copilot-engine.js";

describe("platform reasoning effort", () => {
  it("accepts only the verified effort values", () => {
    assert.equal(DEFAULT_REASONING_EFFORT, "medium");
    assert.deepEqual(REASONING_EFFORTS, ["low", "medium", "high", "xhigh"]);
    for (const effort of REASONING_EFFORTS) assert.equal(isReasoningEffort(effort), true);
    for (const value of ["", "auto", "HIGH", null, {}, 1]) assert.equal(isReasoningEffort(value), false);
  });

  it("applies the selected effort to the SDK session and rejects disconnected sessions", async () => {
    const engine = new CopilotEngine({});
    const calls: unknown[] = [];
    const internals = engine as unknown as { engines: Map<string, unknown> };
    internals.engines.set("session", {
      copilotSession: { setModel: async (...args: unknown[]) => { calls.push(args); } },
    });
    await engine.setSessionModel("session", "gpt-6-luna", "high");
    await engine.setSessionModel("session", "gpt-6-luna", "low");
    assert.deepEqual(calls, [
      ["gpt-6-luna", { reasoningEffort: "high" }],
      ["gpt-6-luna", { reasoningEffort: "low" }],
    ]);
    internals.engines.set("disconnected", { copilotSession: null });
    await assert.rejects(engine.setSessionModel("disconnected", "gpt-6-luna", "medium"), /disconnected/);
    await assert.rejects(engine.setSessionModel("missing", "gpt-6-luna", "medium"), /not found/);
  });
});
