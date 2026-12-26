import { existsSync, readFileSync, globSync, realpathSync, lstatSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { join, resolve, relative, isAbsolute } from "node:path";
import { detectRuntime, type DetectedRuntime } from "./detect-runtime.js";

export interface RuntimeProject { directory: string; detected: DetectedRuntime | null; workspace: boolean; }
function inside(root: string, child: string): boolean {
  const rel = relative(root, child);
  return rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\") && !isAbsolute(rel);
}
/** Resolve a workspace application without allowing paths or symlinks outside the project. */
export function resolveRuntimeProject(root: string): RuntimeProject {
  if (!existsSync(root)) return { directory: root, detected: null, workspace: false };
  const actualRoot = realpathSync(root);
  const override = join(root, ".doable", "runtime.json");
  if (existsSync(override)) {
    const config = JSON.parse(readFileSync(override,"utf8")) as { appDirectory?: string };
    if (typeof config.appDirectory !== "string") throw new Error("Runtime configuration requires an appDirectory.");
    const directory = resolve(root,config.appDirectory);
    if (!inside(actualRoot,realpathSync(directory))) throw new Error("Runtime appDirectory must be inside the project.");
    return { directory, detected: detectRuntime(directory), workspace: directory !== resolve(root) };
  }
  let patterns: string[] = [];
  try {
    const pkg = JSON.parse(readFileSync(join(root,"package.json"),"utf8")) as { workspaces?: string[] | {packages?: string[]} };
    patterns = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages ?? [];
  } catch { /* A non-Node project has no package workspaces. */ }
  if (existsSync(join(root,"pnpm-workspace.yaml"))) {
    const yaml = readFileSync(join(root,"pnpm-workspace.yaml"),"utf8");
    const section = yaml.match(/^packages:\s*\n((?:[ \t]+.*(?:\n|$))*)/m)?.[1] ?? "";
    patterns.push(...Array.from(section.matchAll(/^\s*-\s*['"]?([^'"\s#]+)['"]?/gm), m=>m[1]!));
  }
  if (!patterns.length) return { directory: root, detected: detectRuntime(root), workspace: false };
  const candidates = new Set<string>();
  for (const pattern of patterns) {
    if (pattern.startsWith("!") || pattern.includes("..") || isAbsolute(pattern)) continue;
    for (const file of globSync(pattern.replace(/\/$/,"") + "/package.json", { cwd: root, exclude: ["**/node_modules/**","**/.git/**"] })) {
      const directory = resolve(root,file,"..");
      if (!inside(actualRoot,realpathSync(directory))) continue;
      if (detectRuntime(directory)) candidates.add(directory);
    }
  }
  if (candidates.size > 1) throw new Error("Multiple workspace applications found. Set .doable/runtime.json appDirectory to the application directory.");
  if (candidates.size === 1) {
    const directory = [...candidates][0]!;
    return { directory, detected: detectRuntime(directory), workspace: true };
  }
  return { directory: root, detected: detectRuntime(root), workspace: false };
}

export function configureRuntimeProject(root: string, appDirectory: string): RuntimeProject {
  if (!appDirectory || isAbsolute(appDirectory)) throw new Error("Use a relative application directory.");
  const directory = resolve(root,appDirectory);
  if (!inside(realpathSync(root),realpathSync(directory))) throw new Error("Application directory must be inside the project.");
  const detected = detectRuntime(directory);
  if (!detected) throw new Error("No supported runtime was detected in that directory.");
  const metadata = join(root,".doable");
  if (existsSync(metadata) && lstatSync(metadata).isSymbolicLink()) throw new Error("Invalid runtime metadata directory.");
  mkdirSync(metadata,{recursive:true});
  const temp = join(metadata,"runtime-" + process.pid + "-" + Date.now() + ".tmp");
  writeFileSync(temp,JSON.stringify({appDirectory},null,2),{flag:"wx"});
  renameSync(temp,join(metadata,"runtime.json"));
  return {directory,detected,workspace: directory !== resolve(root)};
}
