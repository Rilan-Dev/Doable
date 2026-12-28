import test from "node:test";
import assert from "node:assert/strict";
import { AgentRuntimeCapabilityError, AgentRuntimeTimeoutError, type AgentRuntimeEvent } from "../agent-runtime.js";
import { NativeOrbinRuntime, sendBoundedNativeTurn, type NativeEnginePort } from "../native-orbin-runtime.js";

function engine(events: Array<Record<string, unknown>>) {
  let aborted = 0, disconnected = 0;
  const port = {
    async createSession() { return "session"; },
    async resumeSession(id: string) { return id; },
    async sendMessage(_id: string, _prompt: string, _files: unknown, emit: (event: unknown) => void) {
      for (const event of events) emit(event);
    },
    async abortSession() { aborted++; },
    async disconnectSession() { disconnected++; },
    async getSessionMessages() { return events; },
  } as unknown as NativeEnginePort;
  return { port, aborted: () => aborted, disconnected: () => disconnected };
}

test("native runtime projects visible text and correlated tools without private reasoning", async () => {
  const fake = engine([
    { type: "assistant.message_delta", data: { messageId: "m", deltaContent: "Hello <thi" } },
    { type: "assistant.message_delta", data: { messageId: "m", deltaContent: "nk>private</think> world" } },
    { type: "assistant.message", data: { messageId: "m", content: "Hello <think>private</think> world" } },
    { type: "tool.execution_start", data: { toolName: "read_file", toolCallId: "a", arguments: { path: "src/app.ts", token: "secret" } } },
    { type: "tool.execution_complete", data: { toolCallId: "a", success: true, result: "ok" } },
    { type: "assistant.reasoning_delta", data: { deltaContent: "private" } },
  ]);
  const runtime = new NativeOrbinRuntime(fake.port);
  const events: AgentRuntimeEvent[] = [];
  assert.deepEqual(await runtime.sendMessage("session", "hello", { onEvent: e => events.push(e) }), { reason: "completed" });
  assert.equal(events.filter(e => e.type === "text").map(e => e.text).join(""), "Hello  world");
  assert.deepEqual(events.filter(e => e.type === "tool_call" || e.type === "tool_result").map(e => [e.type, e.name, e.callId]),
    [["tool_call", "read_file", "a"], ["tool_result", "read_file", "a"]]);
  assert.ok(!JSON.stringify(events).includes("private"));
  assert.ok(!JSON.stringify(events).includes("secret"));
  await assert.rejects(runtime.pause("session"), AgentRuntimeCapabilityError);
  await runtime.closeSession("session");
  assert.equal(fake.disconnected(), 1);
});

test("step limits cancel the native run and do not project subsequent events", async () => {
  const fake = engine([
    { type: "assistant.turn_start" }, { type: "assistant.turn_start" },
    { type: "assistant.message_delta", data: { deltaContent: "too late" } },
  ]);
  const runtime = new NativeOrbinRuntime(fake.port);
  const events: AgentRuntimeEvent[] = [];
  assert.deepEqual(await runtime.sendMessage("session", "hello", { maxSteps: 1, onEvent: e => events.push(e) }), { reason: "step_limit" });
  assert.equal(fake.aborted(), 1);
  assert.deepEqual(events, []);
  await assert.rejects(runtime.sendMessage("session", "hello", { maxSteps: 0 }), /positive integer/);
});

test("timeouts and pre-cancelled requests have explicit finish reasons", async () => {
  const fake = engine([]);
  const port = { ...fake.port, async sendMessage() { throw new AgentRuntimeTimeoutError(); } };
  const runtime = new NativeOrbinRuntime(port);
  assert.deepEqual(await runtime.sendMessage("session", "hello"), { reason: "timeout" });
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await runtime.sendMessage("session", "hello", { signal: controller.signal }), { reason: "cancelled" });
});

test("a provider session error fails the bounded turn", async () => {
  const fake = engine([{ type: "session.error", data: { message: "provider unavailable" } }]);
  await assert.rejects(sendBoundedNativeTurn(fake.port, "session", "hello", undefined, () => {}), /provider session failed/);
});
