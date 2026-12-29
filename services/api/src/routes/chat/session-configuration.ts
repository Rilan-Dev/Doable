import { createHash } from "node:crypto";
import { readdirSync, readFileSync, lstatSync } from "node:fs";
import { join } from "node:path";

/** Hash the SDK-visible configuration without storing prompt or credential text. */
export function configurationFingerprint(
  prompt: string, tools: Array<{ name?: string; description?: string; parameters?: unknown }>,
  skillDirectories: string[] | undefined,
): string {
  const hash = createHash("sha256").update(prompt);
  hash.update(JSON.stringify(tools.map(t => [t.name, t.description, t.parameters])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))));
  let count = 0;
  function visit(dir: string, depth: number): void {
    if (depth > 5 || count >= 256) return;
    try {
      for (const name of readdirSync(dir).sort()) {
        if (++count > 256) break;
        const file = join(dir, name), st = lstatSync(file);
        hash.update(file);
        if (st.isDirectory()) visit(file, depth + 1);
        else if (st.isFile() && st.size <= 1024 * 1024) hash.update(readFileSync(file));
      }
    } catch { hash.update("unavailable"); }
  }
  for (const dir of [...(skillDirectories ?? [])].sort()) { hash.update(dir); visit(dir, 0); }
  return hash.digest("hex");
}
