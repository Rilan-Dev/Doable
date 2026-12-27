import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync, unlinkSync, rmSync, symlinkSync, utimesSync, watch, type FSWatcher } from "node:fs";
import { join, resolve, relative, isAbsolute, dirname } from "node:path";
import { createRequire } from "node:module";

const mirrorName = ".orbin-next-preview";
const configs = ["next.config.mjs","next.config.js","next.config.cjs","next.config.ts"];
const excluded = new Set([mirrorName,".next",".git",".orbin","node_modules","dist-server",...configs]);
function info(p: string) { try { return lstatSync(p); } catch { return null; } }
function ensureDirectory(p: string) {
  const st = info(p);
  if (st?.isSymbolicLink() || (st && !st.isDirectory())) unlinkSync(p);
  mkdirSync(p,{recursive:true});
}
function syncEntry(root: string, mirror: string, rel: string, force = false) {
  if (!rel || isAbsolute(rel) || rel.split(/[\\/]/).some(p => p === ".." || excluded.has(p))) return;
  const source = join(root,rel), target = join(mirror,rel);
  const st = info(source), dst = info(target);
  if (!st) {
    if (dst) rmSync(target,{recursive:true,force:true});
    return;
  }
  if (st.isSymbolicLink()) {
    if (dst) rmSync(target,{recursive:true,force:true});
    return;
  }
  if (st.isDirectory()) {
    ensureDirectory(target);
    for (const name of readdirSync(source)) syncEntry(root,mirror,join(rel,name),force);
    for (const name of readdirSync(target)) {
      if (!excluded.has(name) && !info(join(source,name))) rmSync(join(target,name),{recursive:true,force:true});
    }
    return;
  }
  if (!st.isFile()) return;
  ensureDirectory(dirname(target));
  // Older mirrors used hardlinks. Detach them before writing so a source
  // replacement cannot leave Next watching the previous inode.
  if (dst && (dst.isSymbolicLink() || !dst.isFile() || dst.nlink > 1 ||
      (dst.dev === st.dev && dst.ino === st.ino))) rmSync(target,{recursive:true,force:true});
  else if (!force && dst && dst.size === st.size && Math.abs(dst.mtimeMs - st.mtimeMs) < 2) return;
  copyFileSync(source,target);
  // Preserve source timestamps for inexpensive reconciliation.
  utimesSync(target,st.atime,st.mtime);
}

/** Apply a platform write/delete immediately, including atomic source saves. */
export function syncNextPreviewFile(root: string, rel: string): void {
  const mirror = join(root,mirrorName);
  if (!info(mirror)?.isDirectory() || info(mirror)?.isSymbolicLink()) return;
  syncEntry(root,mirror,rel,true);
}

/** Recover missed filesystem events and remove entries deleted or renamed
 * since the previous scan. Keep Next-generated files outside this inventory. */
function reconcileNextPreview(root: string, mirror: string, known: Set<string>): void {
  const current = new Set(readdirSync(root).filter(name => !excluded.has(name) &&
    name !== "next-env.d.ts"));
  for (const name of current) syncEntry(root,mirror,name);
  for (const name of known) {
    if (!current.has(name)) rmSync(join(mirror,name),{recursive:true,force:true});
  }
  known.clear();
  for (const name of current) known.add(name);
}
/** Next route discovery needs real directories. Copy source files so edits
 * reach the watched workspace even when editors replace source inodes. */
export function prepareNextPreview(root: string, basePath: string): string {
  const dir = join(root,mirrorName);
  if (info(dir)?.isSymbolicLink()) throw new Error("The preview workspace must be a directory.");
  ensureDirectory(dir);
  const config = configs.find(f => existsSync(join(root,f)));
  for (const name of readdirSync(root)) if (!excluded.has(name)) syncEntry(root,dir,name);
  for (const name of readdirSync(dir)) {
    if (!excluded.has(name) && name !== "next-env.d.ts" && !info(join(root,name))) {
      rmSync(join(dir,name),{recursive:true,force:true});
    }
  }
  const modules = join(root,"node_modules"), linkedModules = join(dir,"node_modules");
  if (existsSync(modules) && !info(linkedModules)) symlinkSync(resolve(modules),linkedModules,process.platform === "win32" ? "junction" : "dir");
  const wrapper = join(dir,config?.endsWith(".ts") ? "next.config.ts" : "next.config.mjs");
  // Next transpiles its TypeScript config before loading it. A static import
  // with a .ts suffix in this generated file also enters the project's
  // TypeScript check, which commonly disallows allowImportingTsExtensions.
  // Load it through the same CommonJS hook Next uses for the config instead.
  const original = config === "next.config.ts"
    ? 'const loaded = require("../next.config.ts");\nconst original = loaded.default ?? loaded;\n'
    : config ? "import original from \"../" + config + "\";\n" : "const original = {};\n";
  const parameters = config === "next.config.ts" ? "phase: string, defaults: unknown" : "phase, defaults";
  const source = original +
    "export default async function(" + parameters + ") {\n  const config = typeof original === \"function\" ? await original(phase, defaults) : await original;\n  return { ...config, basePath: " + JSON.stringify(basePath.replace(/\/$/, "")) + " };\n}\n";
  if (!existsSync(wrapper) || readFileSync(wrapper,"utf8") !== source) writeFileSync(wrapper,source);
  return dir;
}
/** Reflect new files and atomic saves while the preview is running. */
export function watchNextPreview(root: string): () => void {
  const mirror = join(root,mirrorName), watchers: FSWatcher[] = [];
  const known = new Set(readdirSync(root).filter(name => !excluded.has(name) && name !== "next-env.d.ts"));
  const watchDirectory = (name: string) => {
    const source = join(root,name);
    if (excluded.has(name) || !info(source)?.isDirectory() || info(source)?.isSymbolicLink()) return;
    try {
      watchers.push(watch(source,{recursive:true},(_event,file) => {
        if (!file) return;
        try { syncEntry(root,mirror,join(name,String(file))); } catch { /* next event or restart retries */ }
      }));
    } catch { /* filesystem may not support recursive watching */ }
  };
  for (const name of readdirSync(root)) watchDirectory(name);
  try {
    watchers.push(watch(root,(_event,file) => {
      if (!file || excluded.has(String(file))) return;
      const name = String(file);
      try { syncEntry(root,mirror,name); } catch { /* next event retries */ }
      if (info(join(root,name))?.isDirectory()) watchDirectory(name);
    }));
  } catch { /* preview remains usable for existing linked files */ }
  // fs.watch can drop events, particularly across mounts or directory renames.
  // The periodic scan is a fallback and only copies changed files.
  const timer = setInterval(() => {
    try { reconcileNextPreview(root,mirror,known); } catch { /* retry on next scan */ }
  }, 5000);
  timer.unref();
  return () => { clearInterval(timer); watchers.forEach(w => w.close()); };
}
export function nextPreviewFlags(root: string): string[] {
  try {
    const require = createRequire(join(root,"package.json"));
    const pkg = JSON.parse(readFileSync(require.resolve("next/package.json"),"utf8"));
    return Number.parseInt(String(pkg.version),10) >= 16 ? ["--webpack"] : [];
  } catch { return []; }
}
