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
  const previous = process.env.ORBIN_RELEASE_ARCHIVE_DIR;
  process.env.ORBIN_RELEASE_ARCHIVE_DIR = path.join(root, "private");
  try {
    await mkdir(live, { recursive: true });
    await writeFile(path.join(live, "index.html"), "first release");
    await archiveStaticRelease(root, live, identity);
    await writeFile(path.join(live, "index.html"), "second release");
    await restoreStaticRelease(root, live, identity);
    assert.equal(await readFile(path.join(live, "index.html"), "utf8"), "first release");
    await writeFile(path.join(live, "index.html"), "current release");
    await writeFile(path.join(root, "private", identity.projectId, identity.deploymentId, "content", "index.html"), "tampered");
    await assert.rejects(restoreStaticRelease(root, live, identity), /integrity/);
    assert.equal(await readFile(path.join(live, "index.html"), "utf8"), "current release");
    await assert.rejects(restoreStaticRelease(root, live, { ...identity, environment: "preview" }), /manifest/);
    await assert.rejects(promoteDirectory(path.join(root, "missing"), live));
    assert.equal(await readFile(path.join(live, "index.html"), "utf8"), "current release");
  } finally {
    if (previous === undefined) delete process.env.ORBIN_RELEASE_ARCHIVE_DIR; else process.env.ORBIN_RELEASE_ARCHIVE_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects traversal in release identities", async () => {
  await assert.rejects(restoreStaticRelease(os.tmpdir(), os.tmpdir(), { ...identity, projectId: "../other" }), /identity/);
});

test("stores new archives outside the public sites tree and reads legacy archives", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "orbin-private-release-"));
  const sites = path.join(root, "sites"), live = path.join(sites, "live"), privateDir = path.join(root, "private");
  const previous = process.env.ORBIN_RELEASE_ARCHIVE_DIR;
  try {
    await mkdir(live, { recursive: true });
    await writeFile(path.join(live, "index.html"), "private release");
    process.env.ORBIN_RELEASE_ARCHIVE_DIR = privateDir;
    await archiveStaticRelease(sites, live, identity);
    assert.equal(await readFile(path.join(privateDir, identity.projectId, identity.deploymentId, "content", "index.html"), "utf8"), "private release");
    await writeFile(path.join(live, "index.html"), "changed");
    await restoreStaticRelease(sites, live, identity);
    assert.equal(await readFile(path.join(live, "index.html"), "utf8"), "private release");
    const legacy = { ...identity, deploymentId: "33333333-3333-4333-8333-333333333333" };
    delete process.env.ORBIN_RELEASE_ARCHIVE_DIR;
    const legacyRoot = path.join(sites, ".orbin-releases", legacy.projectId, legacy.deploymentId);
    await mkdir(path.dirname(legacyRoot), { recursive: true });
    await import("node:fs/promises").then(fs => fs.cp(path.join(privateDir, identity.projectId, identity.deploymentId), legacyRoot, { recursive: true }));
    const manifestPath = path.join(legacyRoot, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    await writeFile(manifestPath, JSON.stringify({ ...manifest, deploymentId: legacy.deploymentId }));
    process.env.ORBIN_RELEASE_ARCHIVE_DIR = privateDir;
    await restoreStaticRelease(sites, live, legacy);
  } finally {
    if (previous === undefined) delete process.env.ORBIN_RELEASE_ARCHIVE_DIR; else process.env.ORBIN_RELEASE_ARCHIVE_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});
