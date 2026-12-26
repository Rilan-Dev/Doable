import { createRequire } from "node:module";
import { dirname, join } from "node:path";
export function resolveNodeTool(root: string, tool: "next" | "vite"): string {
  const require = createRequire(join(root,"package.json"));
  const manifest = require.resolve(tool + "/package.json");
  return join(dirname(manifest), tool === "next" ? "dist/bin/next" : "bin/vite.js");
}
