import test from "node:test";
import assert from "node:assert/strict";
import { fingerprintToolArguments, runJournaledTool, type JournalEntry, type ToolJournal } from "../execution-journal.js";

function memoryJournal(): ToolJournal {
  const rows = new Map<string, JournalEntry>();
  const key = (k: { projectId: string; userId: string; sessionId: string; callId: string }) =>
    JSON.stringify([k.projectId, k.userId, k.sessionId, k.callId]);
  return {
    async claim(k) {
      const id = key(k), previous = rows.get(id);
      if (previous) return { acquired: false, entry: previous };
      rows.set(id, { toolName: k.toolName, hash: k.hash, status: "running" });
      return { acquired: true };
    },
    async complete(k, result) { rows.set(key(k), { toolName: k.toolName, hash: k.hash, status: "completed", result }); },
    async uncertain(k) { rows.set(key(k), { toolName: k.toolName, hash: k.hash, status: "uncertain" }); },
  };
}

const key = { projectId: "project", userId: "user", sessionId: "session", callId: "call", toolName: "write_file", hash: "hash" };
test("completed calls replay their result without executing again", async () => {
  const journal = memoryJournal();
  let count = 0;
  const execute = async () => ({ count: ++count });
  assert.deepEqual(await runJournaledTool(journal, key, execute), { count: 1 });
  assert.deepEqual(await runJournaledTool(journal, key, execute), { count: 1 });
  assert.equal(count, 1);
  await assert.rejects(runJournaledTool(journal, { ...key, hash: "different" }, execute), /does not match/);
  assert.equal(count, 1);
});

test("a concurrent or interrupted action cannot be executed twice", async () => {
  const journal = memoryJournal();
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  let count = 0;
  const first = runJournaledTool(journal, key, async () => { count++; await wait; return "done"; });
  await new Promise(resolve => setTimeout(resolve, 0));
  await assert.rejects(runJournaledTool(journal, key, async () => { count++; return "duplicate"; }), /running|unknown/i);
  finish();
  assert.equal(await first, "done");
  assert.equal(count, 1);
});

test("a thrown action remains uncertain and is never retried", async () => {
  const journal = memoryJournal();
  await assert.rejects(runJournaledTool(journal, key, async () => { throw new Error("connection lost"); }), /connection lost/);
  await assert.rejects(runJournaledTool(journal, key, async () => "duplicate"), /unknown/i);
});

test("argument fingerprints are stable for object key order", () => {
  assert.equal(fingerprintToolArguments({ a: 1, b: { x: 2, y: 3 } }), fingerprintToolArguments({ b: { y: 3, x: 2 }, a: 1 }));
  assert.notEqual(fingerprintToolArguments({ a: 1 }), fingerprintToolArguments({ a: 2 }));
});
