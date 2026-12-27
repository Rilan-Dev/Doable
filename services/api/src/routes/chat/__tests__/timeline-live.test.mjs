import test from "node:test";
import assert from "node:assert/strict";
import { TimelineWriter, publicTimelinePart } from "../timeline-parts.ts";

test("live parts have the same sequence and content as the durable batch", async () => {
  const batches = [];
  const writer = new TimelineWriter(async batch => { batches.push(batch); });
  const pending = [
    writer.append("text_delta", "Before "),
    writer.append("text_delta", "tools"),
    writer.append("tool_call", { name: "read_file", toolCallId: "a" }),
    writer.append("tool_result", { name: "read_file", toolCallId: "a", success: true }),
    writer.append("text_delta", "After"),
  ];
  await writer.finish();
  const live = await Promise.all(pending);
  assert.deepEqual(live.map(p => [p?.seq, p?.type]), [
    [1, "text"], [2, "text"], [3, "tool_call"], [4, "tool_result"], [5, "text"],
  ]);
  assert.deepEqual(batches[0].parts.map(p => [p.seq, p.endSeq ?? p.seq, p.type]), [
    [1, 2, "text"], [3, 3, "tool_call"], [4, 4, "tool_result"], [5, 5, "text"],
  ]);
});

test("private reasoning is never projected into the public timeline", () => {
  assert.equal(publicTimelinePart("thinking", "private reasoning", 1, 1), undefined);
  assert.equal(publicTimelinePart("tool_call", { name: "x", arguments: { apiKey: "secret" } }, 1, 1).data.arguments, undefined);
});
