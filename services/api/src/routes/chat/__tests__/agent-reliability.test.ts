import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeProviderFingerprint, canResumeProviderSession } from "../provider-continuation.js";
import { canTransitionAgentTurn } from "../agent-lifecycle.js";
import { publicTimelinePart, TimelineWriter, type TimelineBatch } from "../timeline-parts.js";

describe("provider continuation", () => {
  it("binds all provider settings and credentials without exposing them", () => {
    const provider = { type: "openai" as const, baseUrl: "https://example.test", apiKey: "secret", wireApi: "responses" as const };
    const fingerprint = computeProviderFingerprint(provider, "model", "token");
    assert.match(fingerprint, /^[a-f0-9]{64}$/);
    assert.ok(!fingerprint.includes("secret"));
    for (const changed of [
      computeProviderFingerprint({ ...provider, apiKey: "other" }, "model", "token"),
      computeProviderFingerprint({ ...provider, wireApi: "completions" }, "model", "token"),
      computeProviderFingerprint({ ...provider, bearerToken: "other" }, "model", "token"),
      computeProviderFingerprint({ ...provider, azure: { apiVersion: "new" } }, "model", "token"),
      computeProviderFingerprint(provider, "other", "token"),
      computeProviderFingerprint(provider, "model", "other"),
    ]) assert.equal(canResumeProviderSession(fingerprint, changed), false);
    assert.equal(canResumeProviderSession(fingerprint, fingerprint), true);
    assert.equal(canResumeProviderSession(null, fingerprint), false);
  });
});

describe("agent lifecycle", () => {
  it("allows approval and terminal outcomes without restarting terminal turns", () => {
    assert.equal(canTransitionAgentTurn("running", "awaiting_approval"), true);
    assert.equal(canTransitionAgentTurn("awaiting_approval", "running"), true);
    for (const terminal of ["completed", "cancelled", "timed_out", "blocked", "failed"] as const) {
      assert.equal(canTransitionAgentTurn("running", terminal), true);
      assert.equal(canTransitionAgentTurn(terminal, "running"), false);
    }
  });
});

describe("public timeline", () => {
  it("omits reasoning, tool arguments and arbitrary result data", () => {
    assert.equal(publicTimelinePart("thinking", "private", 1, 1), undefined);
    const part = publicTimelinePart("tool_call", { name: "run", path: "a.ts", arguments: { secret: "x" } }, 2, 3);
    assert.deepEqual(part, { seq: 2, at: 3, type: "tool_call", data: { name: "run", path: "a.ts" } });
  });

  it("serializes batches and coalesces text without reordering tools", async () => {
    const batches: TimelineBatch[] = [];
    const writer = new TimelineWriter(async batch => { batches.push(batch); });
    const a = writer.append("text_delta", "Hello");
    const b = writer.append("text_delta", " world");
    const c = writer.append("tool_call", { name: "edit_file" });
    const d = writer.append("tool_result", { name: "edit_file", success: true });
    const e = writer.append("thinking_to_text", "Done");
    assert.equal(await writer.finish(), true);
    await Promise.all([a, b, c, d, e]);
    assert.equal(batches.length, 1);
    assert.equal(batches[0]!.firstSeq, 1);
    assert.equal(batches[0]!.lastSeq, 5);
    assert.deepEqual(batches[0]!.parts.map(p => [p.seq, p.type]), [
      [1, "text"], [3, "tool_call"], [4, "tool_result"], [5, "text"],
    ]);
    assert.equal(batches[0]!.parts[0]!.data, "Hello world");
  });

  it("marks persistence failure and releases all waiting stream writes", async () => {
    const writer = new TimelineWriter(async () => { throw new Error("offline"); });
    const pending = writer.append("text_delta", "hello");
    assert.equal(await writer.finish(), false);
    await pending;
    assert.equal(await writer.finish(), false);
  });
});
