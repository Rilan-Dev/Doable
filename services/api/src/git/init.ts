// ─── Repository Initialization ───────────────────────────────
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execGit } from "./exec.js";

const DEFAULT_GITIGNORE = `node_modules/
dist/
.next/
.turbo/
.cache/
__pycache__/
*.lock
.env
.env.*
.orbin/
`;

export function isGitRepo(projectPath: string): boolean {
  return existsSync(join(projectPath, ".git"));
}

export async function initRepo(projectPath: string): Promise<void> {
  await execGit(projectPath, ["init", "-b", "main"]);
  await execGit(projectPath, ["config", "user.name", "Orbin"]);
  await execGit(projectPath, ["config", "user.email", "noreply@orbin.example"]);

  const gitignorePath = join(projectPath, ".gitignore");
  if (!existsSync(gitignorePath)) {
    await writeFile(gitignorePath, DEFAULT_GITIGNORE, "utf-8");
  }

  await execGit(projectPath, ["add", "-A"]);
  await execGit(projectPath, [
    "commit",
    "-m",
    "Initial commit\n\nOrbin-Type: init",
    "--allow-empty",
  ]);
}

export async function ensureRepo(projectPath: string): Promise<void> {
  if (isGitRepo(projectPath)) return;
  await initRepo(projectPath);
}
