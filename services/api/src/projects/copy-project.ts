/**
 * Copy a project's source tree into another project.
 *
 * Used by "Duplicate project" and "Remix". Previously Duplicate only inserted
 * a new `projects` row — the copy opened as an empty project — and Remix
 * (community.ts) copied text files into `project_files` only, dropping images
 * and fonts the app references.
 *
 * Source of truth is the on-disk tree for chat-built projects, with
 * `project_files` as the fallback for template-only projects. The target gets
 * both: the on-disk tree (so the dev server / preview works immediately) and
 * the `project_files` rows (templates, remix, export).
 *
 * Secrets and regenerable state are never copied: `.env*` (except
 * `.env.example`), `node_modules`, build output and VCS metadata.
 */
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { getProjectPath } from "../ai/project-files.js";
import { sql } from "../db/index.js";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".next",
  ".turbo",
  ".vite",
  ".cache",
  ".parcel-cache",
  ".svelte-kit",
  "__pycache__",
  ".venv",
  "venv",
  "coverage",
  ".nyc_output",
  ".orbin",
]);

/** Total bytes a single copy may write; guards against runaway trees. */
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css", ".scss", ".sass", ".less",
  ".html", ".htm", ".md", ".mdx", ".txt", ".svg", ".vue", ".svelte", ".astro", ".yml", ".yaml",
  ".toml", ".xml", ".csv", ".env.example", ".gitignore", ".npmrc", ".lock", ".map",
]);

function isSecretFile(name: string): boolean {
  return /^\.env(\..+)?$/.test(name) && name !== ".env.example";
}

export interface CopyResult {
  filesCopied: number;
  assetsCopied: number;
}

/**
 * Copy every copyable file from `sourceId` to `targetId`.
 * Text files are also mirrored into `project_files` through `txn` so DB-only
 * consumers (template scaffolding, export) see them.
 */
export async function copyProjectTree(
  sourceId: string,
  targetId: string,
  txn: unknown,
): Promise<CopyResult> {
  const sourceRoot = getProjectPath(sourceId);
  const targetRoot = getProjectPath(targetId);
  const t = txn as typeof sql;
  let filesCopied = 0;
  let assetsCopied = 0;
  let totalBytes = 0;

  let hasDiskTree = false;
  try {
    hasDiskTree = (await stat(sourceRoot)).isDirectory();
  } catch {
    hasDiskTree = false;
  }

  if (!hasDiskTree) {
    // Template-only project: no dev server has touched it yet.
    const rows = await sql<{ file_path: string; content: string }[]>`
      SELECT file_path, content FROM project_files WHERE project_id = ${sourceId}
    `;
    for (const row of rows) {
      if (isSecretFile(row.file_path.split("/").pop() ?? "")) continue;
      const dest = join(targetRoot, row.file_path);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, row.content, "utf-8");
      await t`
        INSERT INTO project_files (project_id, file_path, content)
        VALUES (${targetId}, ${row.file_path}, ${row.content})
        ON CONFLICT (project_id, file_path) DO UPDATE SET content = ${row.content}, updated_at = now()
      `;
      filesCopied += 1;
    }
    return { filesCopied, assetsCopied };
  }

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue; // skips symlinks: never follow them out of the tree
      if (isSecretFile(entry.name)) continue;

      const abs = join(dir, entry.name);
      const rel = relative(sourceRoot, abs).split(/[/\\]/).join("/");
      const st = await stat(abs).catch(() => null);
      if (!st || st.size > MAX_FILE_BYTES) continue;
      totalBytes += st.size;
      if (totalBytes > MAX_TOTAL_BYTES) return;

      const dest = join(targetRoot, rel);
      await mkdir(dirname(dest), { recursive: true });

      const dot = entry.name.lastIndexOf(".");
      const ext = dot === -1 ? "" : entry.name.slice(dot).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext) || dot === -1) {
        const content = await readFile(abs, "utf-8").catch(() => null);
        if (content === null || content.includes("\u0000")) continue;
        await writeFile(dest, content, "utf-8");
        await t`
          INSERT INTO project_files (project_id, file_path, content)
          VALUES (${targetId}, ${rel}, ${content})
          ON CONFLICT (project_id, file_path) DO UPDATE SET content = ${content}, updated_at = now()
        `;
        filesCopied += 1;
      } else {
        await copyFile(abs, dest).catch(() => null);
        assetsCopied += 1;
      }
    }
  }

  await walk(sourceRoot);
  return { filesCopied, assetsCopied };
}
