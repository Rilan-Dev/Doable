// Run: pnpm exec tsx --test packages/shared/src/theme/theme-engine.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hexToRgb,
  rgbToHex,
  rgbToOklch,
  oklchToRgb,
  contrastRatio,
  readableForeground,
  generateScale,
  generateNeutralScale,
  SHADES,
} from "./color-generator";
import {
  THEME_PRESETS,
  DEFAULT_THEME_ID,
  generateThemeTokens,
  generateGlassVariables,
  themeStyleText,
  validateThemeColors,
  validateThemeContrast,
  previewTheme,
  parseEngineColor,
  variablesToCssBlock,
} from "./index";

const PRESET_INPUT = THEME_PRESETS.map((p) => ({
  name: p.name,
  primaryColor: p.primaryColor,
  secondaryColor: p.secondaryColor,
  accentColor: p.accentColor,
}));

test("sRGB ↔ OKLCH round trip preserves colors", () => {
  for (const hex of ["#1D4ED8", "#0D1122", "#D4AF37", "#FFFFFF", "#000000", "#808080", "#D4FF24", "#A31C1B"]) {
    const back = rgbToHex(oklchToRgb(rgbToOklch(hexToRgb(hex))));
    assert.equal(back, hex, `round trip drifted for ${hex}`);
  }
});

test("brand scale preserves the configured color exactly at shade 600", () => {
  const base = rgbToOklch(hexToRgb("#1D4ED8"));
  const scale = generateScale(base);
  assert.equal(rgbToHex(oklchToRgb(scale[600])), "#1D4ED8");
});

test("generated scales are monotonic from light to dark", () => {
  for (const preset of PRESET_INPUT) {
    for (const mode of ["dark", "light"] as const) {
      const tokens = generateThemeTokens({ ...preset, glassmorphismEnabled: true })[mode];
      const lightness = SHADES.map((shade) => rgbToOklch(parseEngineColor(tokens[`--brand-${shade}`])!).l);
      for (let i = 1; i < lightness.length; i++) {
        assert.ok(lightness[i - 1]! >= lightness[i]!, `${preset.name} ${mode}: brand-${SHADES[i]} lighter than brand-${SHADES[i - 1]}`);
      }
    }
  }
});

test("neutral scale inverts in light mode because chrome was authored dark-first", () => {
  const secondary = rgbToOklch(hexToRgb("#0D1122"));
  const dark = generateNeutralScale(secondary, "dark", 0.165);
  const light = generateNeutralScale(secondary, "light", 0.985);
  assert.ok(rgbToOklch(oklchToRgb(dark[950])).l < rgbToOklch(oklchToRgb(dark[400])).l, "dark: 950 is a surface, 400 is text");
  assert.ok(rgbToOklch(oklchToRgb(light[950])).l > rgbToOklch(oklchToRgb(light[400])).l, "light: 950 is a surface, 400 is text");
  // Surface tints carry the secondary hue in dark mode.
  assert.ok(Math.abs(dark[900].h - secondary.h) < 1);
});

test("every preset meets WCAG AA in both appearance modes", () => {
  for (const preset of PRESET_INPUT) {
    const report = validateThemeContrast(generateThemeTokens({ ...preset, glassmorphismEnabled: true }));
    const failed = report.checks.filter((c) => !c.passes).map((c) => `${c.id}=${c.ratio}`);
    assert.deepEqual(failed, [], `${preset.name} failed: ${failed.join(", ")}`);
  }
});

test("readableForeground flips to dark text on light backgrounds", () => {
  assert.ok(readableForeground(hexToRgb("#1D4ED8")).r > 0.9, "white text on royal blue");
  assert.ok(readableForeground(hexToRgb("#D4FF24")).r < 0.1, "near-black text on lime");
});

test("generation is deterministic", () => {
  const a = themeStyleText(generateThemeTokens({ ...PRESET_INPUT[2]!, glassmorphismEnabled: true }));
  const b = themeStyleText(generateThemeTokens({ ...PRESET_INPUT[2]!, glassmorphismEnabled: true }));
  assert.equal(a, b);
});

test("light mode deepens light primaries for legibility while preserving hue", () => {
  const cyber = PRESET_INPUT.find((p) => p.name === "Cyber Terminal")!;
  const base = rgbToOklch(hexToRgb(cyber.primaryColor));
  const light = generateThemeTokens({ ...cyber, glassmorphismEnabled: true }).light;
  const applied = rgbToOklch(parseEngineColor(light["--brand-600"])!);
  assert.ok(applied.l <= 0.58 + 0.01, `light brand-600 lightness ${applied.l.toFixed(3)} should respect the ceiling`);
  assert.ok(Math.abs(applied.h - base.h) < 3, "hue is preserved");
  const dark = generateThemeTokens({ ...cyber, glassmorphismEnabled: true }).dark;
  assert.equal(rgbToHex(parseEngineColor(dark["--brand-600"])!), cyber.primaryColor, "dark mode keeps the exact color");
});

test("dark mode lifts dark primaries so brand text stays legible", () => {
  // Electric Cobalt (#173FAD) is very dark; its dark-mode tint must still pass 3:1 on the canvas.
  const tokens = generateThemeTokens({ ...PRESET_INPUT.find((p) => p.name === "Electric Cobalt")!, glassmorphismEnabled: true }).dark;
  const bg = parseEngineColor(tokens["--background"])!;
  const text = parseEngineColor(tokens["--brand-400"])!;
  assert.ok(contrastRatio(text, bg) >= 4.5, `brand-400 contrast ${contrastRatio(text, bg).toFixed(2)}`);
});

test("validation accepts only six-digit hex colors and normalizes case", () => {
  assert.equal(validateThemeColors({ primaryColor: "#1d4ed8", secondaryColor: "#0D1122", accentColor: "#D4AF37" }).colors?.primaryColor, "#1D4ED8");
  assert.equal(validateThemeColors({ primaryColor: "blue", secondaryColor: "#0D1122", accentColor: "#D4AF37" }).valid, false);
  assert.equal(validateThemeColors({ primaryColor: "#FFF", secondaryColor: "#0D1122", accentColor: "#D4AF37" }).valid, false);
  assert.equal(validateThemeColors(null).valid, false);
});

test("glass tokens resolve to solid, blur-free values when disabled", () => {
  const off = generateGlassVariables(false);
  assert.equal(off["--glass-enabled"], "0");
  assert.equal(off["--glass-blur"], "0px");
  assert.equal(off["--glass-card-alpha"], "1");
  assert.equal(generateGlassVariables(true)["--glass-enabled"], "1");
});

test("stylesheet output targets :root and .dark with HSL triplets", () => {
  const tokens = generateThemeTokens({ ...PRESET_INPUT[2]!, glassmorphismEnabled: false });
  const css = themeStyleText(tokens);
  assert.ok(css.startsWith(":root{") && css.includes("}.dark{"), "light on :root, dark override");
  assert.match(tokens.dark["--background"]!, /^[\d.]+ [\d.]+% [\d.]+%$/, "HSL triplet for hsl(var(--x)) consumers");
  assert.match(tokens.dark["--color-zinc-800"]!, /^oklch\(/, "Tailwind v4 theme variables accept oklch");
  assert.equal(variablesToCssBlock(":root", tokens.light).split(";").length - 1, Object.keys(tokens.light).length);
});

test("preview reports the configuration and a passing contrast report", () => {
  const preview = previewTheme({ ...PRESET_INPUT[0]!, glassmorphismEnabled: true });
  assert.equal(preview.colors.primaryColor, THEME_PRESETS[0]!.primaryColor);
  assert.equal(preview.contrast.passes, true);
  assert.ok(preview.css.length > 1000);
});

test("the default theme is Royal Monarch", () => {
  assert.equal(DEFAULT_THEME_ID, "royal-monarch");
  assert.equal(THEME_PRESETS.length, 13);
});
