import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** Stage a Node-preset Nitro build while preserving its relative asset paths. */
export async function stageTanstackNitroOutput(projectDir: string): Promise<string> {
  const source = path.join(projectDir, ".output");
  const target = path.join(projectDir, "dist-server");
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await cp(source, path.join(target, ".output"), { recursive: true });
  await writeFile(path.join(target, "index.mjs"), 'import "./.output/server/index.mjs";\n', "utf8");
  return target;
}
