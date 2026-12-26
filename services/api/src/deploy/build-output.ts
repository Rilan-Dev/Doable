import { statSync } from "node:fs";
import path from "node:path";

function isFile(file: string): boolean {
  try { return statSync(file).isFile(); } catch { return false; }
}

function marker(file: string): string | null {
  try {
    const stat = statSync(file);
    return stat.isFile() ? `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}` : null;
  } catch { return null; }
}

export function snapshotTanstackOutputs(projectDir: string) {
  return {
    nitro: marker(path.join(projectDir, ".output", "server", "index.mjs")),
    vite: marker(path.join(projectDir, "dist", "server", "server.js")),
  };
}

/** Resolve the deployable artifact emitted by the framework's successful build. */
export function resolveBuildOutput(
  projectDir: string, expected: string, tanstack: boolean,
  before?: ReturnType<typeof snapshotTanstackOutputs>,
): string {
  if (tanstack) {
    const nitro = path.join(projectDir, ".output");
    const vite = path.join(projectDir, "dist");
    const after = snapshotTanstackOutputs(projectDir);
    if (after.nitro && after.vite && before) {
      if (after.nitro !== before.nitro && after.vite === before.vite) return nitro;
      if (after.vite !== before.vite && after.nitro === before.nitro) return vite;
      throw new Error("Ambiguous TanStack build output. Remove the stale build artifacts and retry.");
    }
    if (after.nitro) return nitro;
    if (after.vite) return vite;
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
