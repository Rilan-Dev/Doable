import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type DetectedRuntime = {
  frameworkId: "nextjs-app" | "vite-react" | "vite-js" | "tanstack-start" | "static-html";
  kind: "next-app" | "next-pages" | "next" | "tanstack-start" | "vite" | "static";
  packageManager: "npm" | "pnpm" | "yarn" | "bun";
};

const managers = [
  ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"], ["bun.lock", "bun"], ["bun.lockb", "bun"],
] as const;

/** Inspect only project-owned files. Framework dependencies take precedence over tooling. */
export function detectRuntime(root: string): DetectedRuntime | null {
  const has = (p: string) => existsSync(join(root, p));
  let pkg: { dependencies?: Record<string,string>; devDependencies?: Record<string,string>; packageManager?: string; scripts?: Record<string,string> } = {};
  if (has("package.json")) {
    try { pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")); }
    catch { throw new Error("Invalid package.json. Fix the JSON syntax before starting the preview."); }
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const packageManager = detectPackageManager(root);
  const result = (frameworkId: DetectedRuntime["frameworkId"], kind: DetectedRuntime["kind"]): DetectedRuntime =>
    ({ frameworkId, kind, packageManager });
  if ("next" in deps || ["next.config.js","next.config.mjs","next.config.ts","next.config.cjs"].some(has)) {
    const app = ["app","src/app"].some(has);
    const pages = ["pages","src/pages"].some(has);
    return result("nextjs-app", app ? "next-app" : pages ? "next-pages" : "next");
  }
  if ("@tanstack/react-start" in deps || "@lovable.dev/vite-tanstack-config" in deps ||
      (["src/start.ts","src/start.tsx"].some(has) && ["src/routeTree.gen.ts","routeTree.gen.ts"].some(has))) {
    return result("tanstack-start", "tanstack-start");
  }
  if ("vite" in deps || ["vite.config.ts","vite.config.js","vite.config.mjs","vite.config.mts"].some(has)) {
    return result("react" in deps || "react-dom" in deps || "@vitejs/plugin-react" in deps
      ? "vite-react" : "vite-js", "vite");
  }
  if (has("index.html") && Object.keys(pkg.scripts ?? {}).length === 0) return result("static-html", "static");
  return null;
}

export function detectPackageManager(root: string): DetectedRuntime["packageManager"] {
  let declared: string | undefined;
  try { declared = JSON.parse(readFileSync(join(root,"package.json"),"utf8")).packageManager?.split("@")[0]; } catch { /* use lockfile */ }
  return (["npm","pnpm","yarn","bun"].includes(declared ?? "") ? declared : managers.find(([file]) => existsSync(join(root,file)))?.[1] ?? "npm") as DetectedRuntime["packageManager"];
}
