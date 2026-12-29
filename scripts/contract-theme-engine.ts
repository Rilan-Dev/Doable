#!/usr/bin/env tsx
/**
 * Contract probe: the dynamic theme engine and its consumers agree.
 *
 * Pins the relationships that would otherwise silently drift:
 *   1. apps/web/src/styles/default-theme.css is exactly what the engine
 *      generates for DEFAULT_THEME_PRESET (stale fallback = flash of an
 *      outdated theme when the API is unreachable).
 *   2. The preset rows seeded by migration 108 equal THEME_PRESETS.
 *   3. Every CSS variable the Tailwind config references is produced by the
 *      engine, so `brand-*` / `highlight-*` utilities resolve in every theme.
 *   4. The fixed five-theme system is fully retired from the web app.
 *
 * Exit code 0 = pass. Non-zero = drift; see the messages below.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_THEME_PRESET,
  THEME_PRESETS,
  generateThemeTokens,
  variablesToCssBlock,
} from "@orbin/shared/theme/index";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(here);
const failures: string[] = [];

function check(condition: boolean, message: string) {
  if (!condition) failures.push(message);
}

// ─── 1. Generated fallback is current ─────────────────────────────────────
const tokens = generateThemeTokens({
  primaryColor: DEFAULT_THEME_PRESET.primaryColor,
  secondaryColor: DEFAULT_THEME_PRESET.secondaryColor,
  accentColor: DEFAULT_THEME_PRESET.accentColor,
  glassmorphismEnabled: DEFAULT_THEME_PRESET.glassmorphismEnabled,
});
const expectedBody = `@layer base {\n${variablesToCssBlock(":root", tokens.light)}\n${variablesToCssBlock(".dark", tokens.dark)}\n}\n`;
const fallbackPath = join(repoRoot, "apps", "web", "src", "styles", "default-theme.css");
const fallback = readFileSync(fallbackPath, "utf8");
check(
  fallback.endsWith(expectedBody),
  "default-theme.css is stale — run `pnpm generate:theme-css` and commit the result",
);

// ─── 2. Migration seeds the same presets as the shared package ────────────
const migrationPath = join(repoRoot, "services", "api", "src", "db", "migrations", "108_platform_themes.sql");
const migration = readFileSync(migrationPath, "utf8");
for (const preset of THEME_PRESETS) {
  const row = new RegExp(
    `\\('${preset.id.replace(/[-]/g, "\\-")}',\\s*'${preset.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}',\\s*'[^']*',\\s*'${preset.primaryColor}',\\s*'${preset.secondaryColor}',\\s*'${preset.accentColor}',\\s*${preset.glassmorphismEnabled},\\s*true,\\s*1\\)`,
  );
  check(row.test(migration), `migration 108 seed row differs from THEME_PRESETS for "${preset.name}"`);
}

// ─── 3. Tailwind config ↔ engine variables ────────────────────────────────
const tailwindConfig = readFileSync(join(repoRoot, "apps", "web", "tailwind.config.ts"), "utf8");
const referenced = [...tailwindConfig.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]!);
const produced = new Set([...Object.keys(tokens.light), ...Object.keys(tokens.dark), "--radius"]);
// `--radix-*` variables are supplied at runtime by Radix primitives.
const runtimeOwned = (name: string) => name.startsWith("--radix-") || name === "--x";
for (const name of new Set(referenced)) {
  if (runtimeOwned(name)) continue;
  check(produced.has(name), `tailwind.config.ts references ${name}, which the theme engine does not generate`);
}
const globals = readFileSync(join(repoRoot, "apps", "web", "src", "app", "globals.css"), "utf8");
const globalsRefs = [...globals.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]!);
for (const name of new Set(globalsRefs)) {
  if (runtimeOwned(name)) continue;
  check(produced.has(name), `globals.css references ${name}, which the theme engine does not generate`);
}

// ─── 4. Legacy fixed-theme system is retired ──────────────────────────────
const legacyHits: string[] = [];
const walk = (dir: string) => {
  for (const entry of readdirSafe(dir)) {
    const full = join(dir, entry);
    if (isDir(full)) walk(full);
    else if (/\.(ts|tsx|css)$/.test(entry) && !full.includes("styles/default-theme.css")) {
      const text = readFileSync(full, "utf8");
      if (/data-brand|orbin_brand_theme|useBrandTheme|BRAND_THEMES/.test(text)) legacyHits.push(full.replace(repoRoot + "/", ""));
    }
  }
};
function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
walk(join(repoRoot, "apps", "web", "src"));
check(legacyHits.length === 0, `legacy fixed theme system still referenced in: ${legacyHits.join(", ")}`);

// ─── Report ───────────────────────────────────────────────────────────────
if (failures.length > 0) {
  console.error("[contract-theme-engine] FAILED");
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}
console.log(
  `[contract-theme-engine] OK — fallback current, ${THEME_PRESETS.length} presets seeded consistently, ${new Set(referenced).size} Tailwind variables resolved, legacy theme system retired.`,
);
