import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveBuildOutput, snapshotTanstackOutputs } from "../build-output.js";

function fixture(files: string[], run: (root: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), "doable-output-"));
  try {
    for (const file of files) {
      const full = path.join(root, file);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, "test");
    }
    run(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("TanStack Nitro output takes precedence over a stale dist", () => {
  fixture([".output/server/index.mjs", ".output/public/assets/app.js", "dist/server/server.js"], root => {
    assert.equal(resolveBuildOutput(root, "dist", true), path.join(root, ".output"));
  });
});

test("TanStack Vite server output remains supported", () => {
  fixture(["dist/server/server.js", "dist/client/app.js"], root => {
    assert.equal(resolveBuildOutput(root, "dist", true), path.join(root, "dist"));
  });
});

test("the newly built TanStack layout wins over an older output", () => {
  fixture([".output/server/index.mjs", "dist/server/server.js"], root => {
    const before = snapshotTanstackOutputs(root);
    writeFileSync(path.join(root, "dist/server/server.js"), "new server bundle");
    assert.equal(resolveBuildOutput(root, "dist", true, before), path.join(root, "dist"));
  });
});

test("static Vite and Next exports resolve their own output", () => {
  fixture(["dist/index.html", "out/index.html", ".next/BUILD_ID"], root => {
    assert.equal(resolveBuildOutput(root, "dist", false), path.join(root, "dist"));
    assert.equal(resolveBuildOutput(root, ".next", false), path.join(root, "out"));
  });
});

test("a successful command without deployable artifacts fails early", () => {
  fixture(["dist/assets/app.js"], root => {
    assert.throws(() => resolveBuildOutput(root, "dist", false), /without a deployable output/);
    assert.throws(() => resolveBuildOutput(root, "dist", true), /without a deployable output/);
  });
});
