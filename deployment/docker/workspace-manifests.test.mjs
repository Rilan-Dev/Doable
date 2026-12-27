import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("Docker dependency stage includes every pnpm workspace manifest", () => {
  const workspace = readFileSync(new URL("../../pnpm-workspace.yaml", import.meta.url), "utf8");
  const dockerfile = readFileSync(new URL("./Dockerfile", import.meta.url), "utf8");
  const patterns = [...workspace.matchAll(/^\s*-\s*["']?([^"'#\s]+)["']?\s*$/gm)].map(match => match[1]);
  const manifests = patterns.flatMap(pattern => globSync(`${pattern}/package.json`, { cwd: root }));
  const copied = new Set([...dockerfile.matchAll(/^COPY\s+(\S+\/package\.json)\s+\S+/gm)].map(match => match[1]));
  assert.ok(manifests.length, "No workspace manifests found");
  assert.deepEqual(manifests.filter(manifest => !copied.has(manifest.replaceAll("\\", "/"))), []);
});
