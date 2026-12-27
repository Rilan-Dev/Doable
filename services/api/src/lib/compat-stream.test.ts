import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCompatStream } from "./compat-stream.js";

function stream(parts: string[]) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
}

test("Responses named SSE events retain exact framing at every split", async () => {
  const source = 'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"hello"}\n\nevent: response.completed\ndata: {}\n\n';
  for (let i = 0; i <= source.length; i++) {
    const result = await new Response(normalizeCompatStream(stream([source.slice(0, i), source.slice(i)]), "/responses")).text();
    assert.equal(result, source, `split at ${i}`);
  }
});

test("chat completion filtering removes empty deltas without inventing frame boundaries", async () => {
  const source = 'data: {"choices":[{"delta":{},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{"content":"hello"},"finish_reason":null}]}\n\n';
  const result = await new Response(normalizeCompatStream(stream([source.slice(0, 17), source.slice(17, 56), source.slice(56)]), "/chat/completions")).text();
  assert.equal(result, '\ndata: {"choices":[{"delta":{"content":"hello"},"finish_reason":null}]}\n\n');
});
