import test from "node:test";
import assert from "node:assert/strict";
import { classifyImportError, validImportTarget } from "../import-errors.js";

test("import errors distinguish retryable failures without exposing credentials", () => {
  assert.equal(classifyImportError(new Error("fatal: Authentication failed for https://token@github.com/x")).status, 401);
  assert.equal(classifyImportError(new Error("fatal: Remote branch dev not found")).status, 400);
  assert.equal(classifyImportError(new Error("fatal: repository not found")).status, 404);
  const failure = classifyImportError(new Error("fatal: failed to connect to https://secret@github.com"));
  assert.equal(failure.status, 503);
  assert.ok(!failure.message.includes("secret"));
  assert.equal(classifyImportError(new Error("destination contains an existing project")).status, 409);
});

test("import target rejects URL, option and control-character injection", () => {
  assert.equal(validImportTarget("my-org", "app.v2", "feature/my-branch"), true);
  assert.equal(validImportTarget("bad/owner", "app", "main"), false);
  assert.equal(validImportTarget("owner", "../app", "main"), false);
  assert.equal(validImportTarget("owner", "app", "--upload-pack=bad"), false);
  assert.equal(validImportTarget("owner", "app", "main\nother"), false);
});
