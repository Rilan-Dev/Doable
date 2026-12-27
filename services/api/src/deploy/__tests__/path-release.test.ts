import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { archiveStaticRelease, restoreStaticRelease } from "../release-snapshot.js";

test("a path-hosted publish can restore its previous artifact without changing source", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "orbin-path-release-"));
  const sites = path.join(root, "sites"), build = path.join(root, "build");
  const identity = { projectId: "11111111-1111-4111-8111-111111111111", deploymentId: "22222222-2222-4222-8222-222222222222", environment: "production" as const };
  const previous = process.env.SITES_DIR;
  const previousArchive = process.env.ORBIN_RELEASE_ARCHIVE_DIR;
  process.env.SITES_DIR = sites;
  process.env.ORBIN_RELEASE_ARCHIVE_DIR = path.join(root, "private");
  try {
    const { OrbinPathAdapter } = await import("../adapters/orbin-path.js");
    const adapter = new OrbinPathAdapter();
    await mkdir(build);
    await writeFile(path.join(build, "index.html"), "first");
    const input = { projectId: identity.projectId, projectSlug: "sample", workspaceSlug: "sample", subdomain: "sample", environment: identity.environment, buildOutputDir: build };
    const first = await adapter.deploy(input);
    const live = (first.metadata as { targetDir: string }).targetDir;
    await archiveStaticRelease(sites, live, identity);
    await writeFile(path.join(build, "index.html"), "second");
    await adapter.deploy(input);
    await rm(path.join(build, "index.html"));
    await writeFile(path.join(build, "other.txt"), "invalid build");
    await assert.rejects(adapter.deploy(input));
    assert.equal(await readFile(path.join(live, "index.html"), "utf8"), "second");
    await restoreStaticRelease(sites, live, identity);
    assert.equal(await readFile(path.join(live, "index.html"), "utf8"), "first");
    assert.equal(await readFile(path.join(build, "other.txt"), "utf8"), "invalid build");
  } finally {
    if (previous === undefined) delete process.env.SITES_DIR; else process.env.SITES_DIR = previous;
    if (previousArchive === undefined) delete process.env.ORBIN_RELEASE_ARCHIVE_DIR; else process.env.ORBIN_RELEASE_ARCHIVE_DIR = previousArchive;
    await rm(root, { recursive: true, force: true });
  }
});
