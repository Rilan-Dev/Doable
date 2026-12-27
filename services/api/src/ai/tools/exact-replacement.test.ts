import test from "node:test";
import assert from "node:assert/strict";
import { replaceExact } from "./exact-replacement.js";

test("requires unique exact matches and preserves literal replacement characters", () => {
  assert.equal(replaceExact("aa aa", "aa", "b").ok, false);
  assert.equal(replaceExact("abc", "", "x").ok, false);
  assert.equal(replaceExact("abc", "missing", "x").ok, false);
  assert.deepEqual(replaceExact("aa aa", "aa", "$&", true), { ok: true, content: "$& $&", occurrences: 2 });
  assert.deepEqual(replaceExact("abc", "b", ""), { ok: true, content: "ac", occurrences: 1 });
});
