#!/usr/bin/env node
/**
 * Static audit: unauthorized hardcoded platform branding colors.
 *
 * The platform's visual identity must come from the centralized theme engine
 * (CSS variables generated from the three administrator-configured colors).
 * This script fails when a source file under apps/web/src introduces a
 * hardcoded brand color that is not covered by an allow rule.
 *
 * Preserved on purpose (never flagged):
 *   - functional status colors (red/amber/yellow/green/emerald/rose for
 *     success, warning, error and info states)
 *   - syntax highlighting and code-editor themes
 *   - third-party branding (provider icons, OAuth logos, framework marks)
 *   - sample/mock content (template previews, sample apps, SERP previews)
 *   - neutral scales (zinc/gray/slate/neutral/stone) — already theme-driven
 *     through CSS variables
 *
 * Usage:
 *   node scripts/audit-theme-colors.mjs            # audit (non-zero on violations)
 *   node scripts/audit-theme-colors.mjs --baseline # rewrite the baseline
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const sourceRoot = join(root, "apps", "web", "src");
const baselinePath = join(root, "scripts", "theme-color-audit-baseline.json");

// Brand-hued Tailwind families used as hardcoded branding before the engine.
const BRAND_FAMILIES = ["blue", "sky", "indigo", "violet", "purple", "cyan", "teal", "pink", "fuchsia", "lime"];
const familyPattern = new RegExp(`\\b(?:bg|text|border|ring|from|via|to|fill|stroke|shadow|outline|divide|accent|caret|decoration)-(${BRAND_FAMILIES.join("|")})-(?:\\d{2,3})\\b`, "g");

// Arbitrary hex colors in class names (`bg-[#1E52F1]`) and inline literals.
const hexClassPattern = /\[(#[0-9a-fA-F]{3,8})\]/g;
const inlineColorPattern = /(?:color|background|backgroundColor|borderColor|fill|stroke|stopColor)\s*[:=]\s*["'`](#[0-9a-fA-F]{6}|rgba?\([^)]*\))["'`]/g;
const purpleGlowPattern = /rgba?\(\s*168\s*,\s*85\s*,\s*247/g;

/** Files whose colors are legitimately fixed. Matched against repo-relative POSIX paths. */
const ALLOW_PATHS = [
  /^apps\/web\/src\/components\/templates\//, // template mock previews
  /^apps\/web\/src\/app\/brew-haven\//, // sample application
  /^apps\/web\/src\/modules\/integrations\//, // third-party provider branding
  /^apps\/web\/src\/modules\/ai-settings\/components\/provider-icon/, // provider logos
  /^apps\/web\/src\/modules\/ai-settings\/components\/provider-icons\.tsx$/,
  /^apps\/web\/src\/app\/\(auth\)\/signup\/oauth-icons\.tsx$/,
  /^apps\/web\/src\/app\/\(auth\)\/login\/page\.tsx$/,
  /^apps\/web\/src\/app\/\(dashboard\)\/admin\/email-panel\.tsx$/,
  /^apps\/web\/src\/modules\/editor\/code-editor\//, // syntax highlighting
  /^apps\/web\/src\/modules\/editor\/panels\/speed-panel-data\.ts$/, // Lighthouse score colors
  /^apps\/web\/src\/modules\/editor\/panels\/speed-panel-results\.tsx$/,
  /^apps\/web\/src\/modules\/settings\/components\/project-settings-seo\.tsx$/, // Google SERP preview
  /^apps\/web\/src\/app\/\(dashboard\)\/admin\/trace\//, // trace flame graph palette
  /^apps\/web\/src\/app\/\(dashboard\)\/admin\/dev-servers\//,
  /^apps\/web\/src\/modules\/editor\/runtime-render\//, // sandboxed user-app runtime
  /^apps\/web\/src\/app\/icon\.tsx$/, // static fallback favicon (default theme)
  /^apps\/web\/src\/styles\/default-theme\.css$/,
];

/** Specific literal colors that are functional rather than branding. */
const ALLOW_HEX = new Set([
  "#ffffff", "#fff", "#000000", "#000",
  "#0cce6b", "#ffa400", "#ff4e42", "#f7df1e", "#264de4", "#e34c26", // Lighthouse / language badges
  "#8ab4f8", "#1a0dab", // Google SERP preview
  "#b91c1c", // sandbox error text inside user apps
  "#09090b", // sandbox base surface inside user apps
]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

function isAllowedPath(relPath) {
  return ALLOW_PATHS.some((re) => re.test(relPath));
}

export function audit() {
  const violations = [];
  for (const file of walk(sourceRoot)) {
    const relPath = relative(root, file).split("\\").join("/");
    if (isAllowedPath(relPath)) continue;
    const text = readFileSync(file, "utf8");
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      // Skip comments.
      if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
      for (const match of line.matchAll(hexClassPattern)) {
        const hex = match[1].toLowerCase();
        if (!ALLOW_HEX.has(hex) && !/^#[0-9a-f]{3}$/.test(hex)) {
          violations.push({ file: relPath, line: index + 1, kind: "hex-class", value: match[0], lineText: line.trim().slice(0, 160) });
        }
      }
      if (purpleGlowPattern.test(line)) {
        violations.push({ file: relPath, line: index + 1, kind: "legacy-purple-glow", value: "rgba(168,85,247,…)", lineText: line.trim().slice(0, 160) });
      }
      purpleGlowPattern.lastIndex = 0;
      for (const match of line.matchAll(inlineColorPattern)) {
        const value = match[1].toLowerCase();
        if (!ALLOW_HEX.has(value) && !value.startsWith("rgb")) {
          violations.push({ file: relPath, line: index + 1, kind: "inline-literal", value: match[0], lineText: line.trim().slice(0, 160) });
        }
      }
      // Brand-hued families: only flag in platform chrome files; status/info
      // usages are preserved via the baseline below.
      const families = [...line.matchAll(familyPattern)].map((m) => m[0]);
      for (const value of families) {
        violations.push({ file: relPath, line: index + 1, kind: "brand-family", value, lineText: line.trim().slice(0, 160) });
      }
    });
  }
  return violations;
}

function loadBaseline() {
  try {
    return new Set(JSON.parse(readFileSync(baselinePath, "utf8")));
  } catch {
    return new Set();
  }
}

function keyOf(v) {
  return `${v.file}:${v.kind}:${v.value}`;
}

function main() {
  const violations = audit();
  const rewrite = process.argv.includes("--baseline");
  if (rewrite) {
    const keys = [...new Set(violations.map(keyOf))].sort();
    writeFileSync(baselinePath, `${JSON.stringify(keys, null, 2)}\n`);
    console.log(`[theme-color-audit] baseline rewritten with ${keys.length} accepted entries.`);
    return;
  }
  const baseline = loadBaseline();
  const accepted = [];
  const fresh = [];
  for (const violation of violations) {
    (baseline.has(keyOf(violation)) ? accepted : fresh).push(violation);
  }
  // Report baseline entries that no longer occur, so the baseline can shrink.
  const present = new Set(violations.map(keyOf));
  const stale = [...baseline].filter((key) => !present.has(key));

  console.log(`[theme-color-audit] ${violations.length} hardcoded color usages: ${accepted.length} accepted by baseline, ${fresh.length} new.`);
  if (stale.length > 0) console.log(`[theme-color-audit] ${stale.length} baseline entries are obsolete; run with --baseline to prune.`);

  if (fresh.length > 0) {
    for (const violation of fresh) {
      console.error(`  ✗ ${violation.file}:${violation.line} [${violation.kind}] ${violation.value}\n      ${violation.lineText}`);
    }
    console.error(
      "\nHardcoded platform branding colors are not allowed. Use theme tokens instead:\n" +
        "  bg-brand-600 / text-brand-400 (primary) · bg-highlight-500 (accent) · bg-card / bg-background / text-foreground (surfaces)\n" +
        "  CSS: hsl(var(--brand-500)) · hsl(var(--highlight)) · hsl(var(--muted-foreground))\n" +
        "Functional status colors (red/amber/green…), syntax highlighting and third-party branding are preserved by allow rules.",
    );
    process.exit(1);
  }
  console.log("[theme-color-audit] OK — no unauthorized hardcoded branding colors.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
