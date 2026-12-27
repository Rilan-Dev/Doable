import test from "node:test";
import assert from "node:assert/strict";
import type { SSEStreamingApi } from "hono/streaming";
import type { SessionEvent } from "@github/copilot-sdk";
import { ChannelTokenRouter } from "../../../ai/sse-mapper.js";
import { createProcessEvent } from "../event-processor.js";
import { createInitialState } from "../types.js";

test("visible text streams before a tool and tagged reasoning stays private", () => {
  const frames: Array<{ type: string; data: unknown }> = [];
  const stream = { writeSSE: async (frame: { data: string }) => { frames.push(JSON.parse(frame.data)); } };
  const state = createInitialState();
  const process = createProcessEvent(stream as unknown as SSEStreamingApi, state, new ChannelTokenRouter(),
    "fixture-project", "fixture-user", "fixture-turn", "agent", () => {}, () => {}, () => undefined);
  const emit = (type: string, data: object) => process({ type, data } as unknown as SessionEvent);
  emit("assistant.message_delta", { messageId: "m1", deltaContent: "Before " });
  assert.equal(frames.filter(f => f.type === "text_delta").map(f => f.data).join(""), "Before ");
  emit("assistant.message_delta", { messageId: "m1", deltaContent: "<thi" });
  emit("assistant.message_delta", { messageId: "m1", deltaContent: "nk>private</think>After" });
  emit("assistant.message", { messageId: "m1", content: "Before <think>private</think>After" });
  assert.equal(frames.filter(f => f.type === "text_delta").map(f => f.data).join(""), "Before After");
  assert.ok(!JSON.stringify(frames).includes("private"));
  assert.equal(state.assistantContent, "Before After");
});
