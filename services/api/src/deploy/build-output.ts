import { statSync } from "node:fs";
import path from "node:path";

function isFile(file: string): boolean {
  try { return statSync(file).isFile(); } catch { return false; }
}

/** Resolve the deployable artifact emitted by the framework's successful build. */
export function resolveBuildOutput(projectDir: string, expected: string, tanstack: boolean): string {
  if (tanstack) {
    const nitro = path.join(projectDir, ".output");
    if (isFile(path.join(nitro, "server", "index.mjs"))) return nitro;
    const vite = path.join(projectDir, "dist");
    if (isFile(path.join(vite, "server", "server.js"))) return vite;
  } else if (expected === ".next") {
    const exported = path.join(projectDir, "out");
    if (isFile(path.join(exported, "index.html"))) return exported;
    const next = path.join(projectDir, expected);
    if (isFile(path.join(next, "BUILD_ID")) || isFile(path.join(next, "standalone", "server.js"))) return next;
  } else {
    const output = path.join(projectDir, expected);
    if (isFile(path.join(output, "index.html"))) return output;
    // Other adapters may emit a server entry instead of an HTML document.
    if (isFile(path.join(output, "index.js")) || isFile(path.join(output, "server", "entry.mjs"))) return output;
    if (expected !== "dist") {
      try { if (statSync(output).isDirectory()) return output; } catch { /* missing */ }
    }
  }
  throw new Error(`Build finished without a deployable output (expected ${expected}${tanstack ? ", .output/server/index.mjs or dist/server/server.js" : ""}).`);
}
