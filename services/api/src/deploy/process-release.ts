import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { readRuntimeState, startProcessApp, stopProcessApp, tcpProbe } from "../runtime/process-supervisor.js";
import { stageProcessRelease } from "./release-snapshot.js";

interface ProcessTarget { projectDir: string; host: string; port: number; env?: Record<string, string> }
type Identity = Parameters<typeof stageProcessRelease>[2];

async function waitForClosed(host: string, port: number, pid?: number): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    let exiting = false;
    if (process.platform === "win32" && pid) {
      try { process.kill(pid, 0); exiting = true; } catch { /* exited */ }
    }
    if (!exiting && !(await tcpProbe(host, port, 100))) return true;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return false;
}

async function checkHttp(host: string, port: number): Promise<void> {
  const response = await fetch(`http://${host}:${port}/`, { redirect: "manual", headers: { connection: "close" }, signal: AbortSignal.timeout(5000) });
  await response.body?.cancel();
  if (response.status >= 500) throw new Error("Restored process failed its HTTP health check");
}

async function moveDirectory(source: string, destination: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { await rename(source, destination); return; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== "win32" || attempt >= 40 || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
}

/** Hold the previous managed server until the new deployment is healthy. */
export async function beginManagedProcessPublish(target: ProcessTarget): Promise<{
  commit(): Promise<void>;
  rollback(): Promise<number>;
}> {
  const { projectDir, host, port } = target;
  const live = path.join(projectDir, "dist-server");
  const backup = path.join(projectDir, `.orbin-process-backup-${randomUUID()}`);
  const failed = path.join(projectDir, `.orbin-process-failed-${randomUUID()}`);
  const state = readRuntimeState(live);
  if (host !== "127.0.0.1" || !Number.isSafeInteger(port) || port < 1024 || port > 65535 ||
      !state || state.host !== host || state.port !== port || !Number.isSafeInteger(state.pid) || state.pid <= 1 ||
      !["server.js", "index.mjs", "index.js", "entry.mjs"].includes(state.entry)) {
    throw new Error("Current process state does not match the release runtime");
  }
  stopProcessApp(projectDir);
  if (!(await waitForClosed(host, port, state.pid))) {
    await writeFile(path.join(live, ".orbin-runtime.json"), JSON.stringify(state));
    throw new Error("Current process did not stop");
  }
  try { await moveDirectory(live, backup); }
  catch (error) {
    await startProcessApp({ ...target, entry: state.entry });
    throw error;
  }
  let finished = false;
  return {
    async commit() {
      if (finished) return;
      finished = true;
      await rm(backup, { recursive: true, force: true }).catch(() => {});
    },
    async rollback() {
      if (finished) throw new Error("Process publication has already finished");
      stopProcessApp(projectDir);
      if (!(await waitForClosed(host, port))) throw new Error("New process did not stop; previous release remains backed up");
      try { await moveDirectory(live, failed); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      await moveDirectory(backup, live);
      const pid = await startProcessApp({ ...target, entry: state.entry });
      await checkHttp(host, port);
      finished = true;
      await rm(failed, { recursive: true, force: true }).catch(() => {});
      return pid;
    },
  };
}

/** Restore an immutable server bundle, keeping the previous process recoverable. */
export async function restoreProcessRelease(root: string, target: ProcessTarget, identity: Identity): Promise<number> {
  const { projectDir, host, port } = target;
  if (host !== "127.0.0.1" || !Number.isSafeInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Invalid process address");
  }
  const live = path.join(projectDir, "dist-server");
  const staged = path.join(projectDir, `.orbin-process-stage-${randomUUID()}`);
  const backup = path.join(projectDir, `.orbin-process-backup-${randomUUID()}`);
  const failed = path.join(projectDir, `.orbin-process-failed-${randomUUID()}`);
  await stageProcessRelease(root, staged, identity);
  let stopped = false, moved = false, installed = false, restored = false;
  const state = readRuntimeState(live);
  try {
    if (!state || state.host !== host || state.port !== port || !Number.isSafeInteger(state.pid) || state.pid <= 1 ||
        !["server.js", "index.mjs", "index.js", "entry.mjs"].includes(state.entry)) {
      throw new Error("Current process state does not match the release runtime");
    }
    stopProcessApp(projectDir);
    if (!(await waitForClosed(host, port, state.pid))) {
      await writeFile(path.join(live, ".orbin-runtime.json"), JSON.stringify(state));
      throw new Error("Current process did not stop");
    }
    stopped = true;
    await moveDirectory(live, backup); moved = true;
    await moveDirectory(staged, live); installed = true;
    const pid = await startProcessApp(target);
    await checkHttp(host, port);
    restored = true;
    return pid;
  } catch (error) {
    if (stopped) {
      try {
        if (installed) {
          stopProcessApp(projectDir);
          if (!(await waitForClosed(host, port))) throw new Error("Failed process did not stop");
          await moveDirectory(live, failed);
        }
        if (moved) await moveDirectory(backup, live);
        await startProcessApp({ ...target, entry: state!.entry });
        await checkHttp(host, port);
        await rm(failed, { recursive: true, force: true }).catch(() => {});
      } catch (recoveryError) {
        throw new AggregateError([error, recoveryError], "Process rollback and recovery failed");
      }
    }
    throw error;
  } finally {
    await rm(staged, { recursive: true, force: true }).catch(() => {});
    if (restored) await rm(backup, { recursive: true, force: true }).catch(() => {});
  }
}
