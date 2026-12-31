import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeProviderFingerprint, canResumeProviderSession } from "../provider-continuation.js";
import { canTransitionAgentTurn } from "../agent-lifecycle.js";
import { appendTimelineParts, publicTimelinePart, TimelineWriter, type TimelineBatch } from "../timeline-parts.js";
import { createProcessEvent } from "../event-processor.js";
import { ChannelTokenRouter, mapEventToSSE } from "../../../ai/sse-mapper.js";
import { formatToolPreview } from "@orbin/shared/types/agent-timeline";
import type { ChatStreamState } from "../types.js";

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
  it("omits reasoning and redacts tool previews", () => {
    assert.equal(publicTimelinePart("thinking", "private", 1, 1), undefined);
    assert.equal(publicTimelinePart("tool_call", { name: "run", timelineProgressOnly: true }, 1, 1), undefined);
    assert.equal(publicTimelinePart("tool_result", { name: "run", timelineProgressOnly: true }, 1, 1), undefined);
    const part = publicTimelinePart("tool_call", { name: "run", path: "a.ts", arguments: { secret: "x" } }, 2, 3);
    assert.deepEqual(part, { seq: 2, at: 3, type: "tool_call", data: {
      name: "run", path: "a.ts", previewInput: '{\n  "secret": "[redacted]"\n}',
    } });
    const result = publicTimelinePart("tool_result", {
      name: "run", previewOutput: "Bearer abc123 password=hidden", success: true,
    }, 3, 4);
    assert.equal(result?.type, "tool_result");
    assert.ok(!JSON.stringify(result).includes("abc123"));
    assert.ok(!JSON.stringify(result).includes("hidden"));
  });

  it("bounds previews and masks nested credentials and command flags", () => {
    const preview = formatToolPreview({ command: "run --password hunter2", nested: { apiKey: "private-value" }, output: "Bearer abc123" })!;
    for (const secret of ["hunter2", "private-value", "abc123"]) assert.ok(!preview.includes(secret));
    assert.ok(formatToolPreview("x".repeat(20000))!.length <= 8100);
    const event = mapEventToSSE({ type: "tool.execution_complete", data: {
      toolName: "run_command", toolCallId: "one", result: { output: "ok", password: "hidden" },
    } });
    const serialized = JSON.stringify(event);
    assert.ok(serialized.includes("ok"));
    assert.ok(!serialized.includes("hidden"));
  });

  it("joins Markdown split across persisted batches while preserving tool boundaries", () => {
    const timeline: import("@orbin/shared/types/agent-timeline").AgentTimelinePart[] = [];
    appendTimelineParts(timeline, [{ seq: 1, at: 1, type: "text", data: "**Bo" }]);
    appendTimelineParts(timeline, [
      { seq: 2, at: 2, type: "text", data: "ld**" },
      { seq: 3, at: 3, type: "tool_call", data: { name: "read_file" } },
    ]);
    appendTimelineParts(timeline, [
      { seq: 4, at: 4, type: "text", data: "Next " },
      { seq: 5, at: 5, type: "text", data: "step" },
    ]);
    assert.deepEqual(timeline.map(p => [p.seq, p.type, p.data]), [
      [1, "text", "**Bold**"], [3, "tool_call", { name: "read_file" }], [4, "text", "Next step"],
    ]);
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

describe("ordered public stream", () => {
  it("keeps text around tools and separates explicit reasoning", (t) => {
    t.mock.method(globalThis, "fetch", async () => new Response("{}"));
    const frames: Array<{ type: string; data?: unknown }> = [];
    const stream = { writeSSE: async ({ data }: { data: string }) => { frames.push(JSON.parse(data)); } };
    const state = {
      assistantContent: "", assistantThinking: "", pendingToolNames: [],
      toolCallIdMap: new Map(), pendingArtifacts: new Map(), assistantToolCalls: [],
      leadingTextBuffer: "", leadingTextFlushed: false, usageCollector: null, traceCollector: null,
    } as unknown as ChatStreamState;
    const processEvent = createProcessEvent(
      stream as unknown as Parameters<typeof createProcessEvent>[0], state, new ChannelTokenRouter(),
      "project-test", "user-test", "message-test", "agent", () => {}, () => {}, () => undefined,
    );
    const event = (type: string, data: Record<string, unknown>) =>
      processEvent({ type, data } as unknown as Parameters<typeof processEvent>[0]);
    event("assistant.message_delta", { deltaContent: "Before" });
    event("tool.execution_start", { toolName: "read_file", toolCallId: "one", arguments: { path: "a.ts" } });
    event("tool.execution_complete", { toolName: "read_file", toolCallId: "one", success: true });
    event("assistant.message_delta", { deltaContent: "After" });
    event("assistant.message_delta", { deltaContent: "<thi" });
    event("assistant.message_delta", { deltaContent: "nk>Private</think>" });
    assert.deepEqual(frames.filter(f => ["text_delta", "tool_call", "tool_result"].includes(f.type))
      .map(f => f.type), ["text_delta", "tool_call", "tool_result", "text_delta"]);
    assert.equal(state.assistantContent, "BeforeAfter");
    assert.equal(state.assistantThinking, "Private");
  });
});

describe("untagged reasoning guard", () => {
  it("keeps MiniMax pre-tool text out of public content", (t) => {
    t.mock.method(globalThis, "fetch", async () => new Response("{}"));
    const frames: Array<{ type: string; data?: unknown }> = [];
    const stream = { writeSSE: async ({ data }: { data: string }) => { frames.push(JSON.parse(data)); } };
    const state = {
      assistantContent: "", assistantThinking: "", pendingToolNames: [],
      toolCallIdMap: new Map(), pendingArtifacts: new Map(), assistantToolCalls: [],
      leadingTextBuffer: "", leadingTextFlushed: false, bufferUntaggedReasoning: true,
      usageCollector: null, traceCollector: null,
    } as unknown as ChatStreamState;
    const processEvent = createProcessEvent(
      stream as unknown as Parameters<typeof createProcessEvent>[0], state, new ChannelTokenRouter(),
      "project-test", "user-test", "message-test", "agent", () => {}, () => {}, () => undefined,
    );
    const event = (type: string, data: Record<string, unknown>) =>
      processEvent({ type, data } as unknown as Parameters<typeof processEvent>[0]);
    event("assistant.message_delta", { deltaContent: "Unclassified" });
    event("tool.execution_start", { toolName: "read_file", toolCallId: "one" });
    assert.equal(state.assistantContent, "");
    assert.equal(state.assistantThinking, "Unclassified");
    assert.equal(state.leadingTextBuffer, "");
    assert.equal(frames.some(f => f.type === "text_delta"), false);
  });
});
