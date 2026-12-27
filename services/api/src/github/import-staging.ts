import { lstat, mkdir, mkdtemp, readdir, rename, rm, rmdir } from "node:fs/promises";
import { dirname, join } from "node:path";

async function destinationState(path: string): Promise<"missing" | "empty" | "occupied"> {
  try {
    const entry = await lstat(path);
    if (!entry.isDirectory() || entry.isSymbolicLink()) {
      throw new Error("The import destination is not a safe project directory.");
    }
    return (await readdir(path)).length ? "occupied" : "empty";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw error;
  }
}

/** Clone away from the live workspace, then promote only into an unused destination. */
export async function installImportedRepository(
  destination: string,
  matchesExisting: () => Promise<boolean>,
  clone: (stagedPath: string) => Promise<void>,
): Promise<void> {
  const assertAvailable = async () => {
    const state = await destinationState(destination);
    if (state === "occupied") {
      if (await matchesExisting()) return "already-installed" as const;
      throw new Error("The destination contains an existing project. Import into a new project to preserve its files.");
    }
    return state;
  };
  if (await assertAvailable() === "already-installed") return;
  await mkdir(dirname(destination), { recursive: true });
  const staging = await mkdtemp(join(dirname(destination), ".orbin-import-"));
  try {
    const stagedPath = join(staging, "repository");
    await clone(stagedPath);
    // Check again after the potentially long clone. Never remove a populated
    // directory, including one created by a concurrent scaffold operation.
    const state = await assertAvailable();
    if (state === "already-installed") return;
    if (state === "empty") await rmdir(destination);
    await rename(stagedPath, destination);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
