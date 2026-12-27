import test from "node:test";
import assert from "node:assert/strict";

const projection = await import("./agent-timeline-projection.ts");
const text = (seq, data) => ({ seq, at: 1, type: "text", data });
const tool = (seq, type, id) => ({ seq, at: 1, type, data: { name: "read_file", toolCallId: id } });

test("interleaves text and concurrent tool results in sequence order", () => {
  assert.equal(typeof projection.mergeAgentTimelinePart, "function");
  const events = [text(1, "Before "), tool(2, "tool_call", "a"), tool(3, "tool_call", "b"),
    tool(4, "tool_result", "b"), tool(5, "tool_result", "a"), text(6, "After")];
  let parts = [];
  for (const index of [0, 2, 3, 1, 4, 5, 3]) parts = projection.mergeAgentTimelinePart(parts, events[index]);
  assert.deepEqual(parts.map(p => [p.seq, p.type, p.data.toolCallId ?? p.data]), [
    [1, "text", "Before "], [2, "tool_call", "a"], [3, "tool_call", "b"],
    [4, "tool_result", "b"], [5, "tool_result", "a"], [6, "text", "After"],
  ]);
});

test("merges adjacent text without duplicating replayed deltas", () => {
  let parts = [];
  for (const part of [text(2, "world"), text(1, "Hello "), text(2, "world"), text(3, "!")]) {
    parts = projection.mergeAgentTimelinePart(parts, part);
  }
  assert.deepEqual(parts, [{ seq: 1, endSeq: 3, at: 1, type: "text", data: "Hello world!" }]);
});

test("a persisted text batch replaces its already received prefix", () => {
  const parts = projection.mergeAgentTimelinePart([text(1, "Hello ")],
    { ...text(1, "Hello world"), endSeq: 2 });
  assert.deepEqual(parts, [{ ...text(1, "Hello world"), endSeq: 2 }]);
});
