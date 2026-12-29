import test from "node:test";
import assert from "node:assert/strict";
import { userWantsBuild } from "./stream-recovery.js";

test("read-only requests never trigger a build continuation", () => {
  assert.equal(userWantsBuild("Verify the chat provider. Use a read-only file listing tool to inspect the project root, then reply with the filenames. Do not modify any files."), false);
  assert.equal(userWantsBuild("List the files and explain the structure"), false);
  assert.equal(userWantsBuild("Inspect the project, then fix the login button"), true);
  assert.equal(userWantsBuild("Build a dashboard"), true);
  assert.equal(userWantsBuild("Run the bash tool with exactly this command: printf orbin-approval-check. Wait for approval, then report the result. Do not run any other commands or change files."), false);
  assert.equal(userWantsBuild("Create a help page. Do not change the existing footer."), true);
  assert.equal(userWantsBuild("Do not modify any files."), false);
});
