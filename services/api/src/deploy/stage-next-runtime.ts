import { cp, mkdir, readdir, readlink, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

/** Never publish common credential files accidentally placed in public/. */
export function isPublicAsset(source: string): boolean {
  const name = path.basename(source).toLowerCase();
  return !name.startsWith(".env") && !/\.(?:ppk|pem|key|p12|pfx)$/.test(name);
}

/** Snapshot a regular Next build for the managed Node runtime. */
export async function stageNextRuntime(project: string, build: string, target: string): Promise<void> {
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await cp(build, path.join(target, ".next"), {
    recursive: true,
    verbatimSymlinks: true,
    filter: source => !["cache", "standalone"].includes(path.relative(build, source).split(path.sep)[0] ?? ""),
  });
  // Turbopack can emit absolute dependency links in its build sandbox.
  // Resolve those links against the project's installed dependencies.
  async function repairLinks(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await repairLinks(file);
      else if (entry.isSymbolicLink() && !existsSync(file)) {
        const link = await readlink(file);
        const marker = "/node_modules/";
        const index = link.lastIndexOf(marker);
        if (index < 0) continue;
        const replacement = path.join(project, "node_modules", link.slice(index + marker.length));
        if (!existsSync(replacement)) continue;
        await unlink(file);
        await symlink(replacement, file);
      }
    }
  }
  await repairLinks(path.join(target, ".next"));
  for (const name of ["package.json", "next.config.js", "next.config.mjs", "next.config.cjs", "next.config.ts"]) {
    if (existsSync(path.join(project, name))) await cp(path.join(project, name), path.join(target, name));
  }
  if (existsSync(path.join(project, "public"))) {
    await cp(path.join(project, "public"), path.join(target, "public"), { recursive: true, filter: isPublicAsset });
  }
  await symlink(path.join(project, "node_modules"), path.join(target, "node_modules"), "dir");
  await writeFile(path.join(target, "index.mjs"), `import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
const require = createRequire(import.meta.url);
const next = require("next");
const dir = fileURLToPath(new URL("./", import.meta.url));
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3000);
const app = next({ dev: false, dir, hostname: host, port });
await app.prepare();
createServer(app.getRequestHandler()).listen(port, host);
`, "utf8");
}
