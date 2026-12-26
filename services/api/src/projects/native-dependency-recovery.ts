import { spawn } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";

// Only repair platform binaries declared by these installed build tools.
const parents: Record<string, string> = {
  "@tailwindcss/oxide": "@tailwindcss/oxide",
  "@rolldown/binding": "rolldown",
  "@rollup/rollup": "rollup",
  "@swc/core": "@swc/core",
  lightningcss: "lightningcss",
  "@esbuild": "esbuild",
};

export function missingNativePackage(output: string, platform = process.platform, arch = process.arch, musl = !(
  (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined)?.header?.glibcVersionRuntime
)): { name: string; parent: string } | null {
  const name = output.match(/Cannot find module '([^']+)'/)?.[1];
  if (!name || !["x64", "arm64"].includes(arch)) return null;
  const libc = platform === "linux" ? (musl ? "musl" : "gnu") : null;
  for (const [prefix, parent] of Object.entries(parents)) {
    const stem = prefix === "@esbuild" ? "@esbuild/" : prefix + "-";
    if (!name.startsWith(stem)) continue;
    const suffix = name.slice(stem.length);
    const expected = platform + "-" + arch;
    if (suffix === expected || (libc && suffix === expected + "-" + libc)) return { name, parent };
  }
  return null;
}

function inside(root: string, child: string): boolean {
  const rel = relative(root, child);
  return rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\") && !isAbsolute(rel);
}

export async function nativeRepairPlan(projectPath: string, output: string) {
  const missing = missingNativePackage(output);
  if (!missing) return null;
  const modules = join(projectPath, "node_modules");
  try {
    const root = await realpath(projectPath);
    const realModules = await realpath(modules);
    const manifest = join(modules, missing.parent, "package.json");
    if (!inside(root, realModules) || !inside(realModules, await realpath(manifest))) return null;
    const pkg = JSON.parse(await readFile(manifest, "utf8")) as { optionalDependencies?: Record<string, string> };
    const version = pkg.optionalDependencies?.[missing.name];
    if (!version || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) return null;
    try {
      await lstat(join(modules, missing.name));
      return null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") return null;
    }
    try {
      const resolved = await realpath(createRequire(manifest).resolve(missing.name));
      // NODE_PATH can resolve a different version from the host application.
      if (inside(realModules, resolved)) return null;
    } catch { /* The declared platform package is missing. */ }
    return { ...missing, version };
  } catch {
    return null;
  }
}

export async function repairNativeDependency(projectPath: string, output: string): Promise<boolean> {
  const plan = await nativeRepairPlan(projectPath, output);
  if (!plan) return false;
  const temp = await mkdtemp(join(tmpdir(), "doable-native-"));
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn("npm", ["install", "--prefix", temp, "--no-save", "--package-lock=false",
        "--ignore-scripts", "--no-audit", "--no-fund", plan.name + "@" + plan.version], {
        stdio: "ignore", shell: process.platform === "win32",
        env: { ...process.env, NODE_ENV: "development" },
      });
      const timer = setTimeout(() => child.kill("SIGTERM"), 120000);
      child.once("error", err => { clearTimeout(timer); reject(err); });
      child.once("close", code => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error("Native dependency installation failed (" + code + ")."));
      });
    });
    const modules = join(projectPath, "node_modules");
    const target = join(modules, plan.name);
    const parent = dirname(target);
    const realModules = await realpath(modules);
    await mkdir(parent, { recursive: true });
    if (!inside(realModules, await realpath(parent))) throw new Error("Invalid native dependency directory.");
    // Never overwrite an existing directory or follow an existing target symlink.
    try {
      await lstat(target);
      throw new Error("Native dependency target already exists.");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    await cp(join(temp, "node_modules", plan.name), target, { recursive: true, force: false, errorOnExist: true });
    return true;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
