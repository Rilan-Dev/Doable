import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { archiveStaticRelease, promoteDirectory, restoreStaticRelease } from "../release-snapshot.js";

const identity = { projectId: "11111111-1111-4111-8111-111111111111", deploymentId: "22222222-2222-4222-8222-222222222222", environment: "production" as const };

test("restores the archived release rather than current source and rejects tampering", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "orbin-release-"));
  const live = path.join(root, "site", "live");
  try {
    await mkdir(live, { recursive: true });
    await writeFile(path.join(live, "index.html"), "first release");
    await archiveStaticRelease(root, live, identity);
    await writeFile(path.join(live, "index.html"), "second release");
    await restoreStaticRelease(root, live, identity);
    assert.equal(await readFile(path.join(live, "index.html"), "utf8"), "first release");
    await writeFile(path.join(live, "index.html"), "current release");
    await writeFile(path.join(root, ".orbin-releases", identity.projectId, identity.deploymentId, "content", "index.html"), "tampered");
    await assert.rejects(restoreStaticRelease(root, live, identity), /integrity/);
    assert.equal(await readFile(path.join(live, "index.html"), "utf8"), "current release");
    await assert.rejects(restoreStaticRelease(root, live, { ...identity, environment: "preview" }), /manifest/);
    await assert.rejects(promoteDirectory(path.join(root, "missing"), live));
    assert.equal(await readFile(path.join(live, "index.html"), "utf8"), "current release");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects traversal in release identities", async () => {
  await assert.rejects(restoreStaticRelease(os.tmpdir(), os.tmpdir(), { ...identity, projectId: "../other" }), /identity/);
});
