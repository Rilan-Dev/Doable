import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync, linkSync, unlinkSync, rmSync, symlinkSync, statSync, watch, type FSWatcher } from "node:fs";
import { join, resolve, relative, isAbsolute, dirname } from "node:path";
import { createRequire } from "node:module";

const mirrorName = ".doable-next-preview";
const configs = ["next.config.mjs","next.config.js","next.config.cjs","next.config.ts"];
const excluded = new Set([mirrorName,".next",".git",".doable","node_modules",...configs]);
function info(p: string) { try { return lstatSync(p); } catch { return null; } }
function ensureDirectory(p: string) {
  const st = info(p);
  if (st?.isSymbolicLink() || (st && !st.isDirectory())) unlinkSync(p);
  mkdirSync(p,{recursive:true});
}
function syncEntry(root: string, mirror: string, rel: string) {
  if (!rel || isAbsolute(rel) || rel.split(/[\\/]/).some(p => p === ".." || excluded.has(p))) return;
  const source = join(root,rel), target = join(mirror,rel);
  const st = info(source), dst = info(target);
  if (!st) {
    if (dst) rmSync(target,{recursive:true,force:true});
    return;
  }
  if (st.isSymbolicLink()) return;
  if (st.isDirectory()) {
    ensureDirectory(target);
    for (const name of readdirSync(source)) syncEntry(root,mirror,join(rel,name));
    return;
  }
  if (!st.isFile()) return;
  ensureDirectory(dirname(target));
  if (["tsconfig.json","next-env.d.ts"].includes(rel)) {
    if (dst?.isSymbolicLink()) unlinkSync(target);
    copyFileSync(source,target);
    return;
  }
  if (dst && !dst.isSymbolicLink() && dst.isFile() && dst.dev === st.dev && dst.ino === st.ino) return;
  if (dst) rmSync(target,{recursive:true,force:true});
  try { linkSync(source,target); } catch { copyFileSync(source,target); }
}
/** Next route discovery does not follow directory symlinks. Link individual
 * files into real directories so the original project remains untouched. */
export function prepareNextPreview(root: string, basePath: string): string {
  const dir = join(root,mirrorName);
  if (info(dir)?.isSymbolicLink()) throw new Error("The preview workspace must be a directory.");
  ensureDirectory(dir);
  const config = configs.find(f => existsSync(join(root,f)));
  for (const name of readdirSync(root)) if (!excluded.has(name)) syncEntry(root,dir,name);
  const modules = join(root,"node_modules"), linkedModules = join(dir,"node_modules");
  if (existsSync(modules) && !info(linkedModules)) symlinkSync(resolve(modules),linkedModules,process.platform === "win32" ? "junction" : "dir");
  const wrapper = join(dir,config?.endsWith(".ts") ? "next.config.ts" : "next.config.mjs");
  const source = (config ? "import original from \"../" + config + "\";\n" : "const original = {};\n") +
    "export default async function(phase, defaults) {\n  const config = typeof original === \"function\" ? await original(phase, defaults) : await original;\n  return { ...config, basePath: " + JSON.stringify(basePath.replace(/\/$/, "")) + " };\n}\n";
  if (!existsSync(wrapper) || readFileSync(wrapper,"utf8") !== source) writeFileSync(wrapper,source);
  return dir;
}
/** Reflect new files and atomic saves while the preview is running. */
export function watchNextPreview(root: string): () => void {
  const mirror = join(root,mirrorName), watchers: FSWatcher[] = [];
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
  return () => watchers.forEach(w => w.close());
}
export function nextPreviewFlags(root: string): string[] {
  try {
    const require = createRequire(join(root,"package.json"));
    const pkg = JSON.parse(readFileSync(require.resolve("next/package.json"),"utf8"));
    return Number.parseInt(String(pkg.version),10) >= 16 ? ["--webpack"] : [];
  } catch { return []; }
}
