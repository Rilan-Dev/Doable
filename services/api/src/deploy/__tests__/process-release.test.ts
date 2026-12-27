import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { archiveProcessRelease, getArchivedReleaseKind, stageProcessRelease } from "../release-snapshot.js";
import { beginManagedProcessPublish, restoreProcessRelease } from "../process-release.js";
import { startProcessApp, stopProcessApp, tcpProbe } from "../../runtime/process-supervisor.js";

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>(resolve => server.close(() => resolve()));
  return address.port;
}
const server = (text: string) => `require('node:http').createServer((req,res)=>res.end(${JSON.stringify(text)})).listen(process.env.PORT,process.env.HOST);`;
const request = (url: string) => fetch(url, { headers: { connection: "close" } });

test("process rollback validates artifacts and recovers the running release on startup failure", { timeout: 60000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "orbin-process-release-"));
  const previousArchive = process.env.ORBIN_RELEASE_ARCHIVE_DIR;
  process.env.ORBIN_RELEASE_ARCHIVE_DIR = path.join(root, "private");
  const projectDir = path.join(root, "project"), live = path.join(projectDir, "dist-server");
  const first = path.join(root, "first"), broken = path.join(root, "broken"), sites = path.join(root, "sites");
  const identity = { projectId: "11111111-1111-4111-8111-111111111111", deploymentId: "22222222-2222-4222-8222-222222222222", environment: "production" as const };
  const bad = { ...identity, deploymentId: "33333333-3333-4333-8333-333333333333" };
  const host = "127.0.0.1", port = await freePort();
  try {
    for (const dir of [live, first, broken]) await mkdir(dir, { recursive: true });
    await writeFile(path.join(live, "server.js"), server("second"));
    await writeFile(path.join(first, "server.js"), server("first"));
    await writeFile(path.join(broken, "server.js"), "process.exit(2);");
    await archiveProcessRelease(sites, first, identity);
    await archiveProcessRelease(sites, broken, bad);
    assert.equal(await getArchivedReleaseKind(sites, identity), "process");
    await startProcessApp({ projectDir, host, port });
    const url = `http://${host}:${port}`;
    assert.equal(await (await request(url)).text(), "second");
    await restoreProcessRelease(sites, { projectDir, host, port }, identity);
    assert.equal(await (await request(url)).text(), "first");
    await assert.rejects(restoreProcessRelease(sites, { projectDir, host, port }, bad));
    assert.equal(await (await request(url)).text(), "first");
    const staged = path.join(root, "staged");
    await stageProcessRelease(sites, staged, identity);
    assert.equal(await readFile(path.join(staged, "server.js"), "utf8"), server("first"));
    await writeFile(path.join(root, "private", identity.projectId, identity.deploymentId, "content", "server.js"), "tampered");
    await assert.rejects(restoreProcessRelease(sites, { projectDir, host, port }, identity), /integrity/);
    assert.equal(await (await request(url)).text(), "first");
  } finally {
    if (previousArchive === undefined) delete process.env.ORBIN_RELEASE_ARCHIVE_DIR; else process.env.ORBIN_RELEASE_ARCHIVE_DIR = previousArchive;
    stopProcessApp(projectDir);
    for (let i = 0; i < 30 && await tcpProbe(host, port, 100); i++) await new Promise(r => setTimeout(r, 100));
    await rm(root, { recursive: true, force: true });
  }
});

test("a failed managed publish restores the previous server and a successful one can commit", { timeout: 60000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "orbin-process-publish-"));
  const projectDir = path.join(root, "project"), live = path.join(projectDir, "dist-server");
  const host = "127.0.0.1", port = await freePort();
  const target = { projectDir, host, port };
  try {
    await mkdir(live, { recursive: true });
    await writeFile(path.join(live, "server.js"), server("original"));
    await startProcessApp(target);
    const failed = await beginManagedProcessPublish(target);
    await mkdir(live);
    await writeFile(path.join(live, "server.js"), "process.exit(2);");
    await assert.rejects(startProcessApp(target));
    await failed.rollback();
    const url = `http://${host}:${port}`;
    assert.equal(await (await request(url)).text(), "original");
    const next = await beginManagedProcessPublish(target);
    await mkdir(live);
    await writeFile(path.join(live, "server.js"), server("updated"));
    await startProcessApp(target);
    await next.commit();
    assert.equal(await (await request(url)).text(), "updated");
    await assert.rejects(next.rollback(), /already finished/);
  } finally {
    stopProcessApp(projectDir);
    for (let i = 0; i < 30 && await tcpProbe(host, port, 100); i++) await new Promise(r => setTimeout(r, 100));
    await rm(root, { recursive: true, force: true });
  }
});

test("process archives preserve internal links and reject external links", { skip: process.platform === "win32" }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "orbin-process-links-"));
  const previousArchive = process.env.ORBIN_RELEASE_ARCHIVE_DIR;
  process.env.ORBIN_RELEASE_ARCHIVE_DIR = path.join(root, "private");
  const source = path.join(root, "source"), sites = path.join(root, "sites");
  const identity = { projectId: "11111111-1111-4111-8111-111111111111", deploymentId: "22222222-2222-4222-8222-222222222222", environment: "production" as const };
  try {
    await mkdir(source);
    await writeFile(path.join(source, "server.js"), server("linked"));
    await symlink("server.js", path.join(source, "entry.mjs"));
    await archiveProcessRelease(sites, source, identity);
    const staged = path.join(root, "staged");
    await stageProcessRelease(sites, staged, identity);
    assert.equal(await readFile(path.join(staged, "entry.mjs"), "utf8"), server("linked"));
    await assert.rejects(stageProcessRelease(sites, staged, identity), /already exists/);
    assert.equal(await readFile(path.join(staged, "server.js"), "utf8"), server("linked"));
    await writeFile(path.join(root, "outside"), "private");
    await symlink("../outside", path.join(source, "external"));
    await assert.rejects(archiveProcessRelease(sites, source, { ...identity, deploymentId: "33333333-3333-4333-8333-333333333333" }), /external symbolic link/);
  } finally {
    if (previousArchive === undefined) delete process.env.ORBIN_RELEASE_ARCHIVE_DIR; else process.env.ORBIN_RELEASE_ARCHIVE_DIR = previousArchive;
    await rm(root, { recursive: true, force: true });
  }
});
