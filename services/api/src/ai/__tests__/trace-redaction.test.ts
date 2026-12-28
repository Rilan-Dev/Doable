import test from "node:test";
import assert from "node:assert/strict";
import { redactTraceData } from "../trace-redaction.js";

test("trace data excludes provider reasoning, credentials and private continuation state", () => {
  const secret = "fixture-secret-value";
  const data = redactTraceData("sdk_event", {
    sdk_type: "tool.execution_complete",
    data: {
      arguments: { path: "src/page.tsx", apiKey: secret },
      headers: { Authorization: secret },
      reasoning_content: secret,
      providerSignature: secret,
      nested: JSON.stringify({ refresh_token: secret, ok: true }),
      blocks: [{ type: "reasoning", text: secret }],
      text: "Bearer sk-abcdefghijklmnopqrstuvwxyz1234567890",
    },
  });
  const text = JSON.stringify(data);
  assert.ok(!text.includes(secret));
  assert.ok(!text.includes("abcdefghijklmnopqrstuvwxyz1234567890"));
  assert.ok(text.includes("src/page.tsx"));
  assert.deepEqual(redactTraceData("thinking_delta", { text: secret, chars: 7, total_thinking_chars: 7 }),
    { chars: 7, total_thinking_chars: 7 });
  assert.deepEqual(redactTraceData("sdk_event", { sdk_type: "assistant.reasoning_delta", seq: 2, data: secret }),
    { sdk_type: "assistant.reasoning_delta", seq: 2 });
  assert.deepEqual(redactTraceData("sse_emit", { sse_type: "thinking", data: secret }), { sse_type: "thinking" });
});
