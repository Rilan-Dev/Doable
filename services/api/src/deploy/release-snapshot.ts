import { createHash, randomUUID } from "node:crypto";
import { cp, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Environment = "preview" | "production";
interface ReleaseIdentity { projectId: string; deploymentId: string; environment: Environment }
interface Manifest extends ReleaseIdentity { version: 1; digest: string; fileCount: number }

function releaseDir(root: string, identity: ReleaseIdentity): string {
  if (!UUID.test(identity.projectId) || !UUID.test(identity.deploymentId)) throw new Error("Invalid release identity");
  return path.join(root, ".orbin-releases", identity.projectId, identity.deploymentId);
}

async function digestDirectory(root: string): Promise<{ digest: string; fileCount: number }> {
  const hash = createHash("sha256");
  let fileCount = 0;
  async function walk(relative: string): Promise<void> {
    const entries = await readdir(path.join(root, relative));
    for (const name of entries.sort()) {
      const child = path.join(relative, name);
      const info = await lstat(path.join(root, child));
      if (info.isDirectory()) { await walk(child); continue; }
      if (!info.isFile()) throw new Error("Release contains a symbolic link or special file");
      const contents = await readFile(path.join(root, child));
      hash.update(JSON.stringify([child.split(path.sep).join("/"), contents.length]));
      hash.update(contents);
      fileCount++;
    }
  }
  await walk("");
  if (!fileCount) throw new Error("Release is empty");
  return { digest: hash.digest("hex"), fileCount };
}

// Both directories must be on the same filesystem. Restore the previous tree
// if promotion fails, and leave the backup in place if restoration also fails.
export async function promoteDirectory(staged: string, live: string): Promise<void> {
  if (!(await lstat(staged)).isDirectory()) throw new Error("Staged release is missing");
  const backup = path.join(path.dirname(live), `.orbin-backup-${randomUUID()}`);
  let hadLive = false;
  try { await rename(live, backup); hadLive = true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  try { await rename(staged, live); }
  catch (error) {
    if (hadLive) {
      try { await rename(backup, live); }
      catch (restoreError) { throw new AggregateError([error, restoreError], "Promotion and restoration failed"); }
    }
    throw error;
  }
  if (hadLive) await rm(backup, { recursive: true, force: true }).catch(() => {});
}

export async function archiveStaticRelease(root: string, source: string, identity: ReleaseIdentity): Promise<void> {
  const destination = releaseDir(root, identity);
  await lstat(path.join(source, "index.html"));
  const original = await digestDirectory(source);
  const temp = `${destination}.tmp-${randomUUID()}`;
  await mkdir(temp, { recursive: true, mode: 0o700 });
  try {
    const content = path.join(temp, "content");
    await cp(source, content, { recursive: true, dereference: false });
    const copied = await digestDirectory(content);
    if (copied.digest !== original.digest) throw new Error("Release changed during archive");
    const manifest: Manifest = { version: 1, ...identity, ...copied };
    await writeFile(path.join(temp, "manifest.json"), JSON.stringify(manifest), { mode: 0o600 });
    await rename(temp, destination);
  } finally { await rm(temp, { recursive: true, force: true }).catch(() => {}); }
}

export async function restoreStaticRelease(root: string, live: string, identity: ReleaseIdentity): Promise<void> {
  const source = releaseDir(root, identity);
  const manifest = JSON.parse(await readFile(path.join(source, "manifest.json"), "utf8")) as Manifest;
  if (manifest.version !== 1 || manifest.projectId !== identity.projectId ||
      manifest.deploymentId !== identity.deploymentId || manifest.environment !== identity.environment) {
    throw new Error("Release manifest does not match the requested deployment");
  }
  const content = path.join(source, "content");
  const checked = await digestDirectory(content);
  if (checked.digest !== manifest.digest || checked.fileCount !== manifest.fileCount) throw new Error("Release integrity check failed");
  await lstat(path.join(content, "index.html"));
  await mkdir(path.dirname(live), { recursive: true });
  const staged = path.join(path.dirname(live), `.orbin-restore-${randomUUID()}`);
  try {
    await cp(content, staged, { recursive: true, dereference: false });
    const copied = await digestDirectory(staged);
    if (copied.digest !== manifest.digest) throw new Error("Restored release failed validation");
    await promoteDirectory(staged, live);
  } finally { await rm(staged, { recursive: true, force: true }).catch(() => {}); }
}
