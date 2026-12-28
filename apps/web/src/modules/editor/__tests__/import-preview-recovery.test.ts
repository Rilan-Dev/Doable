import test from "node:test";
import assert from "node:assert/strict";
import { nextImportPreviewRepair, readImportPreviewRecovery, importRecoveryKey } from "../import-preview-recovery.js";

const empty = { attempts: 0, signatures: [] };
const compile = { code: "PREVIEW_COMPILE_FAILED", stage: "compilation", message: "SyntaxError", file: "src/app.tsx" };

test("import recovery continues through distinct failures and stops repeated errors", () => {
  const first = nextImportPreviewRepair(empty, compile);
  assert.ok(first);
  assert.equal(nextImportPreviewRepair(first, compile), null);
  const second = nextImportPreviewRepair(first, { ...compile, message: "Cannot find module" });
  assert.ok(second);
  const third = nextImportPreviewRepair(second, { ...compile, message: "Another error" });
  assert.ok(third);
  assert.equal(nextImportPreviewRepair(third, compile), null);
  assert.equal(nextImportPreviewRepair(third, { ...compile, message: "Cannot find module" }), null);
  assert.equal(nextImportPreviewRepair(empty, { ...compile, stage: "configuration" }), null);
  assert.equal(nextImportPreviewRepair(empty, { ...compile, stage: "startup" }), null);
  assert.ok(nextImportPreviewRepair(empty, { ...compile, stage: "startup", dependency: "native-addon" }));
});

test("recovery state is scoped to the imported project and rejects malformed storage", () => {
  const values = new Map([[importRecoveryKey("p"), JSON.stringify(empty)]]);
  const storage = { getItem: (key: string) => values.get(key) ?? null } as unknown as Storage;
  assert.deepEqual(readImportPreviewRecovery(storage, "p"), empty);
  assert.equal(readImportPreviewRecovery(storage, "other"), null);
  values.set(importRecoveryKey("p"), '{"attempts":0,"signatures":[1]}');
  assert.equal(readImportPreviewRecovery(storage, "p"), null);
});
