import test from "node:test";
import assert from "node:assert/strict";
const viewModule = await import("./agent-timeline-view.ts");
const { buildAgentTimelineView, summarizeToolActivities } = viewModule.default ?? viewModule;

const text = (seq, data) => ({ seq, at: seq, type: "text", data });
const tool = (seq, type, id, name = "read_file", extra = {}) => ({
  seq, at: seq, type, data: { name, ...(id ? { toolCallId: id } : {}), ...extra },
});

test("pairs parallel calls by id and keeps text between activity runs", () => {
  const view = buildAgentTimelineView([
    text(1, "Before "), text(2, "tools."), tool(3, "tool_call", "a"), tool(4, "tool_call", "b", "edit_file"),
    tool(5, "tool_result", "b", "edit_file", { success: false }), tool(6, "tool_result", "a", "read_file", { success: true }),
    text(7, "After"), tool(8, "tool_call", "c", "run_command"), tool(9, "tool_result", "c", "run_command"),
  ]);
  assert.deepEqual(view.map(item => item.kind), ["part", "activity", "part", "activity"]);
  assert.equal(view[0].part.data, "Before tools.");
  assert.deepEqual(view[1].activities.map(a => [a.part.seq, a.result.seq]), [[3, 6], [4, 5]]);
  assert.equal(summarizeToolActivities(view[1].activities), "1 file read · 1 file change");
  assert.equal(view[3].activities[0].result.seq, 9);
});

test("keeps late and orphan results at their recorded position", () => {
  const view = buildAgentTimelineView([
    tool(1, "tool_call", "a"), text(2, "Meanwhile"), tool(3, "tool_result", "a", "read_file", { success: false }),
    tool(4, "tool_result", "missing", "search"), tool(5, "tool_call", undefined), tool(6, "tool_result", undefined),
  ]);
  assert.equal(view[0].activities[0].resultLater, true);
  assert.equal(view[0].activities[0].result, undefined);
  assert.equal(view[1].part.data, "Meanwhile");
  assert.deepEqual(view[2].activities.map(a => a.part.seq), [3, 4, 5, 6]);
  assert.equal(view[2].activities[0].part.data.success, false);
});

test("does not combine text across approvals or sequence gaps", () => {
  const approval = { seq: 2, at: 2, type: "approval_request", data: { id: "x", toolName: "write_file" } };
  const view = buildAgentTimelineView([text(1, "Before"), approval, text(3, "After"), text(5, " gap")]);
  assert.deepEqual(view.map(item => item.part.seq), [1, 2, 3, 5]);
});

test("counts searches and unrecognized tools without implying success", () => {
  const [item] = buildAgentTimelineView([
    tool(1, "tool_call", "a", "search"), tool(2, "tool_call", "b", "grep"),
    tool(3, "tool_call", "c", "custom_tool"), tool(4, "tool_result", "orphan", "other"),
  ]);
  assert.equal(summarizeToolActivities(item.activities), "2 searches · 1 tool action · 1 result");
});
