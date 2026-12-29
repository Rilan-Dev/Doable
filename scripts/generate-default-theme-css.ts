/**
 * Generates apps/web/src/styles/default-theme.css from the shared theme engine.
 *
 * The file is the static fallback used before the server-resolved theme is
 * applied (and when the API is unreachable). Regenerate after changing the
 * default preset or the engine:
 *
 *   pnpm exec tsx scripts/generate-default-theme-css.ts
 *
 * scripts/contract-default-theme-css.ts fails CI when the file is stale.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { DEFAULT_THEME_PRESET, generateThemeTokens, variablesToCssBlock } from "@orbin/shared/theme/index";

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, "..", "apps", "web", "src", "styles", "default-theme.css");

const tokens = generateThemeTokens({
  primaryColor: DEFAULT_THEME_PRESET.primaryColor,
  secondaryColor: DEFAULT_THEME_PRESET.secondaryColor,
  accentColor: DEFAULT_THEME_PRESET.accentColor,
  glassmorphismEnabled: DEFAULT_THEME_PRESET.glassmorphismEnabled,
});

const header = `/* eslint-disable */
/* GENERATED FILE — do not edit. Source: packages/shared/src/theme (DEFAULT_THEME_PRESET).
 * Regenerate: pnpm exec tsx scripts/generate-default-theme-css.ts
 *
 * Static fallback for the "${DEFAULT_THEME_PRESET.name}" theme. The active
 * platform theme is injected by the root layout as an inline <style> that
 * overrides everything here, so this file only renders when the server-side
 * theme could not be resolved.
 */
`;
// Glass variables are mode-independent; emit them once on :root (light block already contains them).
const light = variablesToCssBlock(":root", tokens.light);
const dark = variablesToCssBlock(".dark", tokens.dark);
writeFileSync(target, `${header}@layer base {\n${light}\n${dark}\n}\n`);
console.log(`[default-theme] wrote ${target} (${light.length + dark.length} bytes)`);
