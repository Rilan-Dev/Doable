import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cancelUserInputsForProject,
  registerUserInputEmitter,
  requestUserInput,
  resolveUserInput,
  type UserInputRequestEvent,
} from "../user-input-registry.js";

test("questions, answers and cancellation stay within the requesting user and project", async () => {
  const first: UserInputRequestEvent[] = [];
  const second: UserInputRequestEvent[] = [];
  const closeFirst = registerUserInputEmitter("project", "alice", event => first.push(event));
  const closeSecond = registerUserInputEmitter("project", "bob", event => second.push(event));
  try {
    const a = requestUserInput("project", "alice", { prompt: "Choose", dedupeKey: "same" });
    const aAgain = requestUserInput("project", "alice", { prompt: "Choose", dedupeKey: "same" });
    const b = requestUserInput("project", "bob", { prompt: "Choose", dedupeKey: "same" });
    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.notEqual(first[0]!.requestId, second[0]!.requestId);
    assert.equal(resolveUserInput(first[0]!.requestId, "wrong", false, "project", "bob"), false);
    assert.equal(resolveUserInput(first[0]!.requestId, "wrong", false, "other", "alice"), false);
    assert.equal(resolveUserInput(first[0]!.requestId, "wrong", false, "project", undefined), false);
    cancelUserInputsForProject("project", "bob");
    assert.deepEqual(await b, { cancelled: true, reason: "manual" });
    assert.equal(resolveUserInput(first[0]!.requestId, "yes", false, "project", "alice"), true);
    assert.deepEqual(await a, { cancelled: false, value: "yes", freeform: false });
    assert.deepEqual(await aAgain, await a);
    assert.equal(resolveUserInput(first[0]!.requestId, "again", false, "project", "alice"), false);
    assert.deepEqual(await requestUserInput("project", undefined, { prompt: "Choose" }), { cancelled: true, reason: "no_stream" });
  } finally {
    cancelUserInputsForProject("project", "alice");
    cancelUserInputsForProject("project", "bob");
    closeFirst();
    closeSecond();
  }
});
