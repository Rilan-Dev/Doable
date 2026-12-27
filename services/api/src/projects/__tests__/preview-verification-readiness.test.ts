import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { waitForStablePreview } from "../preview-verification-readiness.js";

describe("preview verification readiness", () => {
  it("waits for the same ready version across observations", async () => {
    const states = [
      { version: 1, phase: "ready" as const },
      { version: 1, phase: "building" as const },
      { version: 2, phase: "ready" as const },
      { version: 2, phase: "ready" as const },
    ];
    let time = 0, reads = 0;
    const result = await waitForStablePreview(() => states[reads++], {
      timeoutMs: 100, intervalMs: 10, now: () => time, sleep: async ms => { time += ms; },
    });
    assert.deepEqual(result, { state: "ready", version: 2 });
    assert.equal(reads, 4);
  });
  it("reports failed builds and bounds a pending build", async () => {
    assert.deepEqual(await waitForStablePreview(() => ({ version: 0, phase: "failed" })), { state: "failed" });
    let time = 0;
    assert.deepEqual(await waitForStablePreview(() => ({ version: 0, phase: "building" }), {
      timeoutMs: 30, intervalMs: 10, now: () => time, sleep: async ms => { time += ms; },
    }), { state: "timeout" });
    assert.deepEqual(await waitForStablePreview(() => undefined), { state: "ready" });
  });
});
