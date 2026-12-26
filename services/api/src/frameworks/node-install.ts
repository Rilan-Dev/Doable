import { spawn } from "node:child_process";
import type { FrameworkContext, InstallResult } from "./types.js";
import { detectPackageManager } from "../projects/detect-runtime.js";

export function installNodeDependencies(ctx: FrameworkContext): Promise<InstallResult> {
  const manager = detectPackageManager(ctx.projectPath);
  const args = manager === "npm" ? ["install", "--legacy-peer-deps", "--include=dev", "--no-audit", "--no-fund"] :
    manager === "pnpm" ? ["install", "--prod=false"] :
    manager === "yarn" ? ["install"] : ["install"];
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const child = spawn(manager, args, { cwd: ctx.projectPath, shell: process.platform === "win32",
      env: { ...process.env, ...ctx.env, NODE_ENV: "development" }, stdio: ["ignore","pipe","pipe"] });
    let log = "";
    const append = (d: Buffer) => { log = (log + d.toString()).slice(-65536); };
    child.stdout.on("data", append); child.stderr.on("data", append);
    const timer = setTimeout(() => child.kill("SIGTERM"), 180000);
    const abort = () => child.kill("SIGTERM");
    ctx.signal?.addEventListener("abort", abort, { once: true });
    if (ctx.signal?.aborted) abort();
    const done = () => { clearTimeout(timer); ctx.signal?.removeEventListener("abort", abort); };
    child.once("error", err => { done(); reject(err); });
    child.once("close", code => { done(); if (code === 0) resolve({ durationMs: Date.now()-start, log });
      else reject(new Error(`${manager} install exited with code ${code}:\n${log}`)); });
  });
}
