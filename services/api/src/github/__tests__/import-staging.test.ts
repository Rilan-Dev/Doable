import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installImportedRepository } from "../import-staging.js";

async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "orbin-import-test-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}

test("a failed clone leaves the destination untouched and removes staging", async () => fixture(async root => {
  const target = join(root, "project");
  await assert.rejects(installImportedRepository(target, async () => false, async staged => {
    await mkdir(staged);
    await writeFile(join(staged, "partial"), "partial");
    throw new Error("network failed");
  }), /network failed/);
  assert.deepEqual(await readdir(root), []);
}));

test("a completed clone is promoted once and an interrupted import can be retried", async () => fixture(async root => {
  const target = join(root, "project");
  let clones = 0;
  const clone = async (staged: string) => {
    clones++;
    await mkdir(staged);
    await writeFile(join(staged, "package.json"), "{}");
  };
  const matches = async () => (await readFile(join(target, "package.json"), "utf8")) === "{}";
  await installImportedRepository(target, matches, clone);
  await installImportedRepository(target, matches, clone);
  assert.equal(clones, 1);
  assert.deepEqual(await readdir(root), ["project"]);
}));

test("an unrelated existing project is never overwritten", async () => fixture(async root => {
  const target = join(root, "project");
  await mkdir(target);
  await writeFile(join(target, "important.txt"), "keep");
  let cloned = false;
  await assert.rejects(installImportedRepository(target, async () => false, async () => { cloned = true; }), /existing project/i);
  assert.equal(cloned, false);
  assert.equal(await readFile(join(target, "important.txt"), "utf8"), "keep");
}));

test("an empty destination can be safely populated", async () => fixture(async root => {
  const target = join(root, "project");
  await mkdir(target);
  await installImportedRepository(target, async () => false, async staged => {
    await mkdir(staged);
    await writeFile(join(staged, "index.html"), "hello");
  });
  assert.equal(await readFile(join(target, "index.html"), "utf8"), "hello");
}));
