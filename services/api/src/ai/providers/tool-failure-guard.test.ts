import test from "node:test";
import assert from "node:assert/strict";
import { ToolFailureGuard } from "./tool-failure-guard.js";

test("blocks identical failed calls and permits a changed strategy", () => {
  const guard = new ToolFailureGuard();
  const args = { path: "app/page.tsx", old_string: "missing" };
  const failure = { resultType: "success", textResultForLlm: '{"success":false,"error":"not found"}' };
  assert.equal(guard.denial("edit_file", args), undefined);
  guard.record("edit_file", args, failure);
  assert.ok(guard.record("edit_file", args, failure));
  guard.record("edit_file", args, failure);
  assert.ok(guard.denial("edit_file", { old_string: "missing", path: "app/page.tsx" }));
  assert.equal(guard.denial("edit_file", { ...args, old_string: "actual" }), undefined);
  guard.record("read_file", { path: args.path }, { resultType: "success", textResultForLlm: "source" });
  assert.equal(guard.denial("edit_file", args), undefined);
});

test("handles provider failures and resets between turns", () => {
  const guard = new ToolFailureGuard();
  for (let i = 0; i < 3; i++) guard.record("read_file", {}, { resultType: "failure" });
  assert.ok(guard.denial("read_file", {}));
  guard.reset();
  assert.equal(guard.denial("read_file", {}), undefined);
});
