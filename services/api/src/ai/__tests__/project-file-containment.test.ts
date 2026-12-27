import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("rejects sibling traversal and symlink escapes", { skip: process.platform === "win32" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "orbin-containment-"));
  const previous = process.env.ORBIN_PROJECTS_DIR;
  process.env.ORBIN_PROJECTS_DIR = root;
  try {
    mkdirSync(join(root, "project"));
    mkdirSync(join(root, "project-other"));
    symlinkSync(join(root, "project-other"), join(root, "project", "escape"), "dir");
    const { resolveFilePath, FileAccessError } = await import("../project-files.js");
    assert.equal(resolveFilePath("project", "src/new.ts"), join(root, "project", "src/new.ts"));
    assert.throws(() => resolveFilePath("project", "../project-other/file"), FileAccessError);
    assert.throws(() => resolveFilePath("project", "escape/new.ts"), FileAccessError);
  } finally {
    if (previous === undefined) delete process.env.ORBIN_PROJECTS_DIR;
    else process.env.ORBIN_PROJECTS_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
