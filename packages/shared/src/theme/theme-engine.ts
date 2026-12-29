/**
 * Orbin dynamic theme engine.
 *
 * Three configured colors (primary, secondary, accent) plus a Glassmorphism
 * flag are expanded into a complete set of CSS design tokens for both
 * resolved appearance modes. Generation is deterministic and pure: the same
 * input always yields the same tokens on the server and in the browser.
 *
 * Token families:
 *  - `--brand-50..950`        interaction palette derived from the primary color
 *  - `--highlight-50..950`    highlight palette derived from the accent color
 *  - `--color-{zinc,gray,slate,neutral,stone}-*`  surface palette derived from
 *    the secondary color (the platform chrome consumes surfaces through these)
 *  - shadcn-style semantic tokens (`--background`, `--card`, `--primary`, …)
 *  - gradient, shadow and Glassmorphism effect tokens
 *
 * Text tokens are contrast-corrected so every theme meets WCAG AA.
 */

import {
  type Oklch,
  type Rgb,
  type Shade,
  SHADES,
  clamp,
  contrastRatio,
  ensureContrast,
  generateNeutralScale,
  generateScale,
  hexToRgb,
  hslTriplet,
  mixRgb,
  normalizeHexColor,
  oklchString,
  oklchToRgb,
  readableForeground,
  rgbToOklch,
} from "./color-generator";
import type {
  ContrastCheck,
  ContrastReport,
  ThemeColors,
  ThemeCss,
  ThemeEngineInput,
  ThemeMode,
  ThemeTokens,
  ThemeVariables,
} from "./theme.types";

// ─── Validation ────────────────────────────────────────────────

export type ThemeColorsValidation =
  | { valid: true; colors: ThemeColors; errors: Record<string, never> }
  | { valid: false; colors: null; errors: Partial<Record<keyof ThemeColors, string>> };

const COLOR_KEYS: (keyof ThemeColors)[] = ["primaryColor", "secondaryColor", "accentColor"];

/**
 * Validate the three configurable colors. Accepts `#RRGGBB` (any case) and
 * returns normalized uppercase values.
 */
export function validateThemeColors(input: Partial<ThemeColors> | null | undefined): ThemeColorsValidation {
  const errors: Partial<Record<keyof ThemeColors, string>> = {};
  const colors: Partial<ThemeColors> = {};
  if (!input || typeof input !== "object") {
    return { valid: false, colors: null, errors: { primaryColor: "Theme colors are required" } };
  }
  for (const key of COLOR_KEYS) {
    const normalized = normalizeHexColor(input[key]);
    if (!normalized) {
      errors[key] = `${key.replace(/Color$/, "")} color must be a 6-digit hex value like #1D4ED8`;
    } else {
      colors[key] = normalized;
    }
  }
  if (Object.keys(errors).length > 0) return { valid: false, colors: null, errors };
  return {
    valid: true,
    colors: colors as ThemeColors,
    errors: {},
  };
}

// ─── Scale tone mapping ────────────────────────────────────────

/**
 * Dark mode lifts very dark brand colors so text and icon tints stay legible
 * against dark surfaces. Values are minimum OKLCH lightness per shade.
 */
const DARK_LIGHTNESS_FLOORS: Partial<Record<Shade, number>> = {
  50: 0.96,
  100: 0.91,
  200: 0.84,
  300: 0.76,
  400: 0.66,
  500: 0.58,
};

/**
 * Light mode deepens very light brand colors so text stays legible on pale
 * surfaces. Values are maximum OKLCH lightness per shade.
 */
const LIGHT_LIGHTNESS_CEILINGS: Partial<Record<Shade, number>> = {
  300: 0.86,
  400: 0.74,
  500: 0.68,
  600: 0.58,
  700: 0.5,
  800: 0.42,
  900: 0.35,
  950: 0.28,
};

function scaleForMode(base: Oklch, mode: ThemeMode): Record<Shade, Oklch> {
  const scale = generateScale(base);
  for (const shade of SHADES) {
    const current = scale[shade];
    const limit = mode === "dark" ? DARK_LIGHTNESS_FLOORS[shade] : LIGHT_LIGHTNESS_CEILINGS[shade];
    if (limit === undefined) continue;
    const target = mode === "dark" ? Math.max(current.l, limit) : Math.min(current.l, limit);
    if (target !== current.l) {
      scale[shade] = rgbToOklch(oklchToRgb({ ...current, l: target }));
    }
  }
  return scale;
}

// ─── Semantic tokens ───────────────────────────────────────────

/** Functional status colors. Independent of the configured theme on purpose. */
const STATUS_TOKENS: Record<ThemeMode, ThemeVariables> = {
  dark: {
    "--destructive": "0 72.2% 50.6%",
    "--destructive-foreground": "0 0% 98%",
    "--success": "160 84% 39%",
    "--success-foreground": "160 84% 6%",
    "--warning": "38 92% 50%",
    "--warning-foreground": "32 98% 10%",
    "--info": "199 89% 48%",
    "--info-foreground": "204 94% 8%",
  },
  light: {
    "--destructive": "0 84.2% 60.2%",
    "--destructive-foreground": "0 0% 98%",
    "--success": "160 84% 24%",
    "--success-foreground": "0 0% 98%",
    "--warning": "32 95% 38%",
    "--warning-foreground": "0 0% 98%",
    "--info": "201 90% 32%",
    "--info-foreground": "0 0% 98%",
  },
};

function put(out: ThemeVariables, rgb: Rgb, ...names: string[]): void {
  const value = hslTriplet(rgb);
  for (const name of names) out[`--${name}`] = value;
}

function emitScale(out: ThemeVariables, prefix: string, scale: Record<Shade, Oklch>): void {
  for (const shade of SHADES) {
    out[`--${prefix}-${shade}`] = hslTriplet(oklchToRgb(scale[shade]));
  }
}

const NEUTRAL_FAMILIES = ["zinc", "gray", "slate", "stone"] as const;

function emitNeutrals(out: ThemeVariables, tinted: Record<Shade, Oklch>, neutral: Record<Shade, Oklch>, mode: ThemeMode): void {
  for (const shade of SHADES) {
    const tintedValue = oklchString(oklchToRgb(tinted[shade]));
    for (const family of NEUTRAL_FAMILIES) {
      out[`--color-${family}-${shade}`] = tintedValue;
    }
    // `neutral` stays truly neutral in light mode, as it did before the engine.
    out[`--color-neutral-${shade}`] =
      mode === "light" ? oklchString(oklchToRgb({ ...neutral[shade], c: 0 })) : tintedValue;
  }
}

function darkVariables(primary: Oklch, secondary: Oklch, accent: Oklch): ThemeVariables {
  const out: ThemeVariables = {};
  const brand = scaleForMode(primary, "dark");
  const highlight = scaleForMode(accent, "dark");
  emitScale(out, "brand", brand);
  emitScale(out, "highlight", highlight);

  // The secondary color sets the canvas. Its lightness nudges the surface
  // ladder within a range that keeps dark-mode text legible.
  const backgroundL = clamp(secondary.l * 0.9, 0.13, 0.21);
  const neutral = generateNeutralScale(secondary, "dark", backgroundL);
  emitNeutrals(out, neutral, neutral, "dark");

  const background = oklchToRgb(neutral[950]);
  const sidebar = oklchToRgb({ ...neutral[950], l: neutral[950].l + 0.015 });
  const card = oklchToRgb(neutral[900]);
  const popover = oklchToRgb(neutral[800]);
  const muted = mixRgb(oklchToRgb(neutral[900]), oklchToRgb(neutral[800]), 0.5);
  const secondarySurface = oklchToRgb(neutral[800]);

  const foreground = oklchToRgb(
    ensureContrast({ l: 0.95, c: Math.min(secondary.c * 0.1, 0.012), h: secondary.h }, [background], 7),
  );
  const mutedForeground = oklchToRgb(
    ensureContrast(
      { l: 0.62, c: Math.min(secondary.c * 0.3, 0.02), h: secondary.h },
      [background, card, muted, secondarySurface],
      4.5,
    ),
  );

  const primaryRgb = oklchToRgb(brand[500]);
  const hover = oklchToRgb({
    l: backgroundL + 0.09,
    c: Math.min(primary.c * 0.35, 0.05),
    h: primary.h,
  });
  const border = oklchToRgb({ l: backgroundL + 0.11, c: Math.min(secondary.c * 0.4, 0.03), h: secondary.h });
  const input = oklchToRgb({ l: backgroundL + 0.13, c: Math.min(secondary.c * 0.4, 0.03), h: secondary.h });

  put(out, background, "background");
  put(out, foreground, "foreground", "card-foreground", "popover-foreground", "sidebar-foreground", "secondary-foreground", "accent-foreground");
  put(out, card, "card");
  put(out, popover, "popover");
  put(out, muted, "muted");
  put(out, mutedForeground, "muted-foreground", "sidebar-muted-foreground");
  put(out, primaryRgb, "primary", "ring", "sidebar-primary", "sidebar-ring");
  put(out, readableForeground(primaryRgb), "primary-foreground", "sidebar-primary-foreground");
  put(out, secondarySurface, "secondary");
  put(out, hover, "accent", "sidebar-accent");
  put(out, border, "border", "sidebar-border");
  put(out, input, "input");

  const highlightBase = oklchToRgb(highlight[400]);
  put(out, oklchToRgb(ensureContrast(highlight[400], [background, card], 3)), "highlight", "ai-accent");
  put(out, readableForeground(oklchToRgb(highlight[600])), "highlight-foreground");
  put(out, highlightBase, "highlight-soft");
  Object.assign(out, STATUS_TOKENS.dark);

  out["--gradient-brand"] = "linear-gradient(135deg, hsl(var(--brand-600)), hsl(var(--brand-400)))";
  out["--gradient-highlight"] = "linear-gradient(135deg, hsl(var(--brand-600)), hsl(var(--highlight-500)))";
  out["--gradient-ambient"] = [
    "radial-gradient(60% 50% at 12% 0%, hsl(var(--brand-500) / 0.20), transparent 70%)",
    "radial-gradient(45% 40% at 100% 8%, hsl(var(--highlight-500) / 0.14), transparent 70%)",
  ].join(", ");
  out["--shadow-card"] = "0 1px 2px hsl(0 0% 0% / 0.3), 0 8px 24px -12px hsl(0 0% 0% / 0.5)";
  out["--shadow-glow"] = "0 0 24px hsl(var(--brand-500) / 0.25)";
  out["--shadow-highlight-glow"] = "0 0 24px hsl(var(--highlight-500) / 0.30)";
  return out;
}

function lightVariables(primary: Oklch, secondary: Oklch, accent: Oklch): ThemeVariables {
  const out: ThemeVariables = {};
  const brand = scaleForMode(primary, "light");
  const highlight = scaleForMode(accent, "light");
  emitScale(out, "brand", brand);
  emitScale(out, "highlight", highlight);

  const neutral = generateNeutralScale(secondary, "light", 0.985);
  emitNeutrals(out, neutral, neutral, "light");

  const tint = (l: number, c: number) => oklchToRgb({ l, c, h: secondary.h });
  const secC = Math.max(0, secondary.c);
  const background = tint(0.985, Math.min(secC * 0.22, 0.008));
  const card = tint(0.995, Math.min(secC * 0.12, 0.004));
  const popover = tint(0.995, Math.min(secC * 0.12, 0.004));
  const secondarySurface = mixRgb(oklchToRgb(neutral[900]), oklchToRgb(neutral[800]), 0.5);
  const muted = secondarySurface;
  const sidebar = tint(0.975, Math.min(secC * 0.25, 0.01));

  const foreground = oklchToRgb(
    ensureContrast({ l: 0.2, c: Math.min(secC * 0.8, 0.035), h: secondary.h }, [background, card], 7),
  );
  const mutedForeground = oklchToRgb(
    ensureContrast(
      { l: 0.5, c: Math.min(secC * 0.5, 0.03), h: secondary.h },
      [background, card, muted, secondarySurface],
      4.5,
    ),
  );

  const primaryRgb = oklchToRgb(brand[700]);
  const hover = oklchToRgb({ l: 0.94, c: Math.min(primary.c * 0.25, 0.04), h: primary.h });
  const border = tint(0.885, Math.min(secC * 0.3, 0.02));
  const input = tint(0.86, Math.min(secC * 0.3, 0.02));

  put(out, background, "background");
  put(out, foreground, "foreground", "card-foreground", "popover-foreground", "sidebar-foreground", "secondary-foreground", "accent-foreground");
  put(out, card, "card");
  put(out, popover, "popover");
  put(out, muted, "muted");
  put(out, mutedForeground, "muted-foreground", "sidebar-muted-foreground");
  put(out, primaryRgb, "primary", "sidebar-primary");
  put(out, oklchToRgb(brand[600]), "ring", "sidebar-ring");
  put(out, readableForeground(primaryRgb), "primary-foreground", "sidebar-primary-foreground");
  put(out, secondarySurface, "secondary");
  put(out, hover, "accent", "sidebar-accent");
  put(out, border, "border", "sidebar-border");
  put(out, input, "input");

  const highlightBase = oklchToRgb(highlight[700]);
  put(out, oklchToRgb(ensureContrast(highlight[700], [background, card], 3)), "highlight", "ai-accent");
  put(out, readableForeground(oklchToRgb(highlight[600])), "highlight-foreground");
  put(out, highlightBase, "highlight-soft");
  Object.assign(out, STATUS_TOKENS.light);

  out["--gradient-brand"] = "linear-gradient(135deg, hsl(var(--brand-700)), hsl(var(--brand-500)))";
  out["--gradient-highlight"] = "linear-gradient(135deg, hsl(var(--brand-700)), hsl(var(--highlight-600)))";
  out["--gradient-ambient"] = [
    "radial-gradient(60% 50% at 12% 0%, hsl(var(--brand-500) / 0.16), transparent 70%)",
    "radial-gradient(45% 40% at 100% 8%, hsl(var(--highlight-500) / 0.12), transparent 70%)",
  ].join(", ");
  out["--shadow-card"] = "0 1px 2px hsl(0 0% 0% / 0.06), 0 8px 24px -12px hsl(0 0% 0% / 0.12)";
  out["--shadow-glow"] = "0 0 24px hsl(var(--brand-500) / 0.22)";
  out["--shadow-highlight-glow"] = "0 0 24px hsl(var(--highlight-500) / 0.26)";
  return out;
}

// ─── Glassmorphism tokens ──────────────────────────────────────

/**
 * Effect tokens consumed by the shared glass surface classes in
 * `glassmorphism.css`. When Glassmorphism is disabled every token resolves to
 * a solid, blur-free equivalent so the same components render flat.
 */
export function generateGlassVariables(enabled: boolean): ThemeVariables {
  if (!enabled) {
    return {
      "--glass-enabled": "0",
      "--glass-blur": "0px",
      "--glass-saturation": "1",
      "--glass-card-alpha": "1",
      "--glass-panel-alpha": "1",
      "--glass-popover-alpha": "1",
      "--glass-sidebar-alpha": "1",
      "--glass-border-alpha": "1",
      "--glass-shine-alpha": "0",
      "--glass-glow-alpha": "0",
    };
  }
  return {
    "--glass-enabled": "1",
    "--glass-blur": "16px",
    "--glass-saturation": "1.15",
    "--glass-card-alpha": "0.72",
    "--glass-panel-alpha": "0.6",
    "--glass-popover-alpha": "0.88",
    "--glass-sidebar-alpha": "0.7",
    "--glass-border-alpha": "0.14",
    "--glass-shine-alpha": "0.08",
    "--glass-glow-alpha": "0.3",
  };
}

// ─── Public engine API ─────────────────────────────────────────

/** Generate every CSS variable for both appearance modes. */
export function generateThemeTokens(input: ThemeEngineInput): ThemeTokens {
  const primary = rgbToOklch(hexToRgb(input.primaryColor));
  const secondary = rgbToOklch(hexToRgb(input.secondaryColor));
  const accent = rgbToOklch(hexToRgb(input.accentColor));
  const glass = generateGlassVariables(input.glassmorphismEnabled);
  return {
    light: { ...glass, ...lightVariables(primary, secondary, accent) },
    dark: { ...glass, ...darkVariables(primary, secondary, accent) },
  };
}

/** Serialize one variable map to a CSS declaration block. */
export function variablesToCssBlock(selector: string, variables: ThemeVariables): string {
  const body = Object.entries(variables)
    .map(([name, value]) => `${name}:${value};`)
    .join("");
  return `${selector}{${body}}`;
}

/** Build the CSS for a token set: `:root` carries light mode, `.dark` overrides. */
export function buildThemeCss(tokens: ThemeTokens): ThemeCss {
  return {
    light: variablesToCssBlock(":root", tokens.light),
    dark: variablesToCssBlock(".dark", tokens.dark),
  };
}

/** Full stylesheet text for a token set. */
export function themeStyleText(tokens: ThemeTokens): string {
  const css = buildThemeCss(tokens);
  return `${css.light}${css.dark}`;
}

// ─── Contrast validation ───────────────────────────────────────

/** Parse a CSS color produced by this engine into sRGB. Returns null if unknown. */
export function parseEngineColor(value: string | undefined): Rgb | null {
  if (!value) return null;
  const text = value.trim();
  const triplet = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/.exec(text);
  if (triplet) {
    const h = Number(triplet[1]) / 360;
    const s = Number(triplet[2]) / 100;
    const l = Number(triplet[3]) / 100;
    if (s === 0) return { r: l, g: l, b: l };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue = (t: number) => {
      let x = t;
      if (x < 0) x += 1;
      if (x > 1) x -= 1;
      if (x < 1 / 6) return p + (q - p) * 6 * x;
      if (x < 1 / 2) return q;
      if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
      return p;
    };
    return { r: hue(h + 1 / 3), g: hue(h), b: hue(h - 1 / 3) };
  }
  const oklch = /^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/.exec(text);
  if (oklch) {
    return oklchToRgb({ l: Number(oklch[1]) / 100, c: Number(oklch[2]), h: Number(oklch[3]) });
  }
  return null;
}

interface ContrastPair {
  id: string;
  label: string;
  foreground: string;
  background: string;
  required: number;
}

const CONTRAST_PAIRS: ContrastPair[] = [
  { id: "foreground-background", label: "Primary text on background", foreground: "--foreground", background: "--background", required: 7 },
  { id: "foreground-card", label: "Primary text on card", foreground: "--foreground", background: "--card", required: 7 },
  { id: "foreground-popover", label: "Primary text on popover", foreground: "--foreground", background: "--popover", required: 4.5 },
  { id: "muted-background", label: "Secondary text on background", foreground: "--muted-foreground", background: "--background", required: 4.5 },
  { id: "muted-card", label: "Secondary text on card", foreground: "--muted-foreground", background: "--card", required: 4.5 },
  { id: "muted-muted", label: "Secondary text on muted surface", foreground: "--muted-foreground", background: "--muted", required: 4.5 },
  { id: "primary", label: "Text on primary button", foreground: "--primary-foreground", background: "--primary", required: 4.5 },
  { id: "secondary", label: "Text on secondary surface", foreground: "--secondary-foreground", background: "--secondary", required: 4.5 },
  { id: "accent", label: "Text on hover accent", foreground: "--accent-foreground", background: "--accent", required: 4.5 },
  { id: "highlight", label: "Highlight visibility on background", foreground: "--highlight", background: "--background", required: 3 },
];

/** Verify the WCAG contrast of every semantic text pairing in both modes. */
export function validateThemeContrast(tokens: ThemeTokens): ContrastReport {
  const checks: ContrastCheck[] = [];
  for (const mode of ["dark", "light"] as const) {
    const vars = tokens[mode];
    for (const pair of CONTRAST_PAIRS) {
      const fg = parseEngineColor(vars[pair.foreground]);
      const bg = parseEngineColor(vars[pair.background]);
      const ratio = fg && bg ? Math.round(contrastRatio(fg, bg) * 100) / 100 : 0;
      checks.push({
        id: `${mode}:${pair.id}`,
        mode,
        label: pair.label,
        foregroundToken: pair.foreground,
        backgroundToken: pair.background,
        ratio,
        required: pair.required,
        passes: ratio >= pair.required,
      });
    }
  }
  return { passes: checks.every((check) => check.passes), checks };
}

/** Validate, generate and report on a theme configuration (used for previews). */
export function previewTheme(input: ThemeEngineInput) {
  const tokens = generateThemeTokens(input);
  return {
    colors: {
      primaryColor: normalizeHexColor(input.primaryColor)!,
      secondaryColor: normalizeHexColor(input.secondaryColor)!,
      accentColor: normalizeHexColor(input.accentColor)!,
    },
    glassmorphismEnabled: input.glassmorphismEnabled,
    tokens,
    css: themeStyleText(tokens),
    contrast: validateThemeContrast(tokens),
  };
}
