/**
 * Color math for the Orbin dynamic theme engine.
 *
 * All palette generation happens in OKLCH (a perceptually uniform color
 * space) so that generated scales look evenly spaced regardless of the
 * configured hue. Values are converted back to sRGB for delivery as CSS.
 *
 * This module is dependency-free and isomorphic: it runs in the API
 * (validation, preview generation, publishing) and in the browser
 * (instant admin preview and live theme application).
 *
 * References:
 *  - OKLab / OKLCH: Björn Ottosson (https://bottosson.github.io/posts/oklab/)
 *  - WCAG 2.1 relative luminance and contrast ratio.
 */

export interface Rgb {
  /** Red channel, 0..1 */
  r: number;
  /** Green channel, 0..1 */
  g: number;
  /** Blue channel, 0..1 */
  b: number;
}

export interface Oklab {
  l: number;
  a: number;
  b: number;
}

export interface Oklch {
  /** Lightness 0..1 */
  l: number;
  /** Chroma (roughly 0..0.4 for sRGB) */
  c: number;
  /** Hue in degrees, 0..360 */
  h: number;
}

export interface Hsl {
  /** Hue in degrees, 0..360 */
  h: number;
  /** Saturation 0..100 */
  s: number;
  /** Lightness 0..100 */
  l: number;
}

// ─── Parsing / formatting ──────────────────────────────────────

const HEX_RE = /^#([0-9a-f]{6})$/i;

/** Returns true for a 6-digit hex color (`#RRGGBB`). */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_RE.test(value.trim());
}

/** Normalize a hex color to uppercase `#RRGGBB`, or return null when invalid. */
export function normalizeHexColor(value: unknown): string | null {
  if (!isHexColor(value)) return null;
  return value.trim().toUpperCase();
}

/** Parse `#RRGGBB` into linear-channel values. Throws on invalid input. */
export function hexToRgb(hex: string): Rgb {
  const normalized = normalizeHexColor(hex);
  if (!normalized) throw new Error(`Invalid hex color: ${String(hex)}`);
  const n = parseInt(normalized.slice(1), 16);
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
  };
}

/** Format an sRGB color as uppercase `#RRGGBB`. Channels are clamped. */
export function rgbToHex({ r, g, b }: Rgb): string {
  const to255 = (v: number) => Math.round(clamp01(v) * 255);
  const part = (v: number) => to255(v).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

// ─── sRGB ↔ linear ─────────────────────────────────────────────

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

// ─── sRGB ↔ OKLab / OKLCH ──────────────────────────────────────

/** Convert sRGB (0..1 channels) to OKLCH. */
export function rgbToOklch({ r, g, b }: Rgb): Oklch {
  const lr = srgbToLinear(clamp01(r));
  const lg = srgbToLinear(clamp01(g));
  const lb = srgbToLinear(clamp01(b));

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;

  const c = Math.sqrt(a * a + bb * bb);
  let h = (Math.atan2(bb, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l: L, c, h };
}

function oklabToLinearRgb({ l, a, b }: Oklab): Rgb {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;

  const L = l_ * l_ * l_;
  const M = m_ * m_ * m_;
  const S = s_ * s_ * s_;

  return {
    r: 4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    g: -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    b: -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  };
}

function inGamut(linear: Rgb, epsilon = 0.0005): boolean {
  return (
    linear.r >= -epsilon && linear.r <= 1 + epsilon &&
    linear.g >= -epsilon && linear.g <= 1 + epsilon &&
    linear.b >= -epsilon && linear.b <= 1 + epsilon
  );
}

/**
 * Convert OKLCH to sRGB. Out-of-gamut colors are brought back into gamut by
 * reducing chroma (binary search), preserving hue and lightness, then the
 * channels are clamped. Achromatic colors keep hue 0.
 */
export function oklchToRgb({ l, c, h }: Oklch): Rgb {
  const L = clamp(l, 0, 1);
  const C = Math.max(0, c);
  const hr = (h * Math.PI) / 180;
  const toLinear = (chroma: number): Rgb =>
    oklabToLinearRgb({ l: L, a: chroma * Math.cos(hr), b: chroma * Math.sin(hr) });

  let linear = toLinear(C);
  if (!inGamut(linear)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(toLinear(mid))) lo = mid;
      else hi = mid;
    }
    linear = toLinear(lo);
  }
  return {
    r: clamp01(linearToSrgb(clamp01(linear.r))),
    g: clamp01(linearToSrgb(clamp01(linear.g))),
    b: clamp01(linearToSrgb(clamp01(linear.b))),
  };
}

/** Convert OKLCH to an OKLab struct. */
export function oklchToOklab({ l, c, h }: Oklch): Oklab {
  const hr = (h * Math.PI) / 180;
  return { l, a: c * Math.cos(hr), b: c * Math.sin(hr) };
}

/** Convert OKLab to OKLCH. */
export function oklabToOklch({ l, a, b }: Oklab): Oklch {
  const c = Math.sqrt(a * a + b * b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l, c, h };
}

// ─── HSL (legacy CSS triplet format) ───────────────────────────

/** Convert sRGB to HSL. */
export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s: s * 100, l: l * 100 };
}

function roundTo(v: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(v * f) / f;
}

/** Format an sRGB color as a CSS HSL triplet `H S% L%` (no `hsl()` wrapper). */
export function hslTriplet(rgb: Rgb): string {
  const { h, s, l } = rgbToHsl(rgb);
  return `${roundTo(h, 2)} ${roundTo(s, 2)}% ${roundTo(l, 2)}%`;
}

/** Format an sRGB color as a CSS `hsl(H S% L%)` color. */
export function hslString(rgb: Rgb): string {
  return `hsl(${hslTriplet(rgb)})`;
}

/** Format an sRGB color as a CSS `oklch(L C H)` color. */
export function oklchString({ r, g, b }: Rgb): string {
  const { l, c, h } = rgbToOklch({ r, g, b });
  return `oklch(${roundTo(l * 100, 2)}% ${roundTo(c, 4)} ${roundTo(h, 2)})`;
}

/** Format an sRGB color as a CSS `rgb(R G B)` color. */
export function rgbString({ r, g, b }: Rgb): string {
  const to255 = (v: number) => Math.round(clamp01(v) * 255);
  return `rgb(${to255(r)} ${to255(g)} ${to255(b)})`;
}

// ─── Contrast (WCAG 2.1) ───────────────────────────────────────

/** WCAG relative luminance of an sRGB color. */
export function relativeLuminance({ r, g, b }: Rgb): number {
  return 0.2126 * srgbToLinear(clamp01(r)) + 0.7152 * srgbToLinear(clamp01(g)) + 0.0722 * srgbToLinear(clamp01(b));
}

/** WCAG contrast ratio between two sRGB colors (1..21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Adjust the lightness of `fg` (in OKLCH) until it reaches `minRatio`
 * contrast against every background in `bgs`. Lightness moves toward white
 * when the first background is dark, toward black when it is light.
 * Returns the original color when it already satisfies the requirement.
 */
export function ensureContrast(fg: Oklch, bgs: Rgb[], minRatio: number): Oklch {
  const meets = (l: number) => {
    const rgb = oklchToRgb({ ...fg, l });
    return bgs.every((bg) => contrastRatio(rgb, bg) >= minRatio);
  };
  if (meets(fg.l)) return fg;

  const firstBg = bgs[0];
  const bgLum = firstBg ? relativeLuminance(firstBg) : 0;
  const towardLight = bgLum < 0.18;
  const limit = towardLight ? 0.995 : 0.005;
  const step = towardLight ? 0.01 : -0.01;

  let l = fg.l;
  for (let i = 0; i < 100; i++) {
    l = clamp(l + step, 0, 1);
    if (meets(l)) return { ...fg, l };
    if (towardLight ? l >= limit : l <= limit) break;
  }
  return { ...fg, l: clamp(limit, 0, 1) };
}

/**
 * Choose the better-contrasting foreground (white or near-black) for a
 * background color, meeting `minRatio` where possible.
 */
export function readableForeground(bg: Rgb, minRatio = 4.5): Rgb {
  const white: Rgb = { r: 1, g: 1, b: 1 };
  const black: Rgb = { r: 0, g: 0, b: 0 };
  const whiteRatio = contrastRatio(white, bg);
  const blackRatio = contrastRatio(black, bg);
  const preferWhite = whiteRatio >= blackRatio;
  const base = preferWhite ? white : black;
  if ((preferWhite ? whiteRatio : blackRatio) >= minRatio) return base;

  // Slide toward the opposite extreme until the ratio is met.
  const ok = rgbToOklch(bg);
  const fg = ensureContrast(
    { l: preferWhite ? 1 : 0, c: 0, h: ok.h },
    [bg],
    minRatio,
  );
  return oklchToRgb(fg);
}

// ─── Scale generation ──────────────────────────────────────────

export type Shade = 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950;

export const SHADES: readonly Shade[] = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

/**
 * Lightness offsets relative to the base color, which is anchored at shade
 * 600. The spacing mirrors Tailwind's default palettes, so components
 * authored against `brand-400/500/600` keep their intended hierarchy.
 */
const SCALE_LIGHTNESS_OFFSET: Record<Shade, number> = {
  50: 0.47,
  100: 0.4,
  200: 0.33,
  300: 0.24,
  400: 0.14,
  500: 0.07,
  600: 0,
  700: -0.06,
  800: -0.13,
  900: -0.18,
  950: -0.26,
};

/**
 * Chroma multipliers per shade. Mid shades keep the base chroma; very light
 * and very dark shades lose chroma so they remain in the sRGB gamut and
 * read as tints/shades of the same hue rather than muddy colors.
 */
const SCALE_CHROMA_FACTOR: Record<Shade, number> = {
  50: 0.3,
  100: 0.5,
  200: 0.7,
  300: 0.88,
  400: 1,
  500: 1,
  600: 1,
  700: 0.95,
  800: 0.85,
  900: 0.75,
  950: 0.6,
};

/**
 * Generate an 11-step scale (50..950) from a base color in OKLCH.
 * The base color is preserved exactly at shade 600.
 */
export function generateScale(base: Oklch): Record<Shade, Oklch> {
  const scale = {} as Record<Shade, Oklch>;
  // Anchor the ladder on the base color itself so the scale stays monotonic
  // for very light or very dark brand colors; per-mode tone mapping in the
  // engine (floors in dark mode, ceilings in light mode) keeps text legible.
  const anchorL = base.l;
  for (const shade of SHADES) {
    const l = clamp(anchorL + SCALE_LIGHTNESS_OFFSET[shade], 0.12, 0.99);
    const c = Math.max(0, base.c) * SCALE_CHROMA_FACTOR[shade];
    const rgb = oklchToRgb({ l, c, h: base.h });
    scale[shade] = rgbToOklch(rgb);
  }
  // Guarantee the anchor promise: shade 600 is exactly the configured color.
  scale[600] = { ...base };
  return scale;
}

/**
 * Build a neutral (surface) scale from a secondary color for one resolved
 * appearance mode. In dark mode the dark shades are surfaces and the light
 * shades are text; in light mode the ladder is inverted, because the platform
 * chrome was authored dark-first (`bg-zinc-950`, `text-zinc-400`, …) and is
 * flipped through these variables rather than per-component edits.
 */
export function generateNeutralScale(
  secondary: Oklch,
  mode: "dark" | "light",
  backgroundL: number,
): Record<Shade, Oklch> {
  const scale = {} as Record<Shade, Oklch>;
  // Fraction of the secondary chroma used per shade, and an absolute cap.
  const profile: Record<Shade, { factor: number; cap: number }> = {
    50: { factor: 0.08, cap: 0.012 },
    100: { factor: 0.1, cap: 0.014 },
    200: { factor: 0.15, cap: 0.016 },
    300: { factor: 0.2, cap: 0.018 },
    400: { factor: 0.3, cap: 0.02 },
    500: { factor: 0.4, cap: 0.03 },
    600: { factor: 0.5, cap: 0.035 },
    700: { factor: 0.55, cap: 0.05 },
    800: { factor: 0.5, cap: 0.05 },
    900: { factor: 0.5, cap: 0.05 },
    950: { factor: 0.45, cap: 0.05 },
  };
  const secC = Math.max(0, secondary.c);

  if (mode === "dark") {
    const ladder: Record<Shade, number> = {
      50: 0.97, 100: 0.94, 200: 0.87, 300: 0.78, 400: 0.65, 500: 0.52,
      600: 0.42, 700: 0.32, 800: 0.27, 900: 0.205, 950: 0.16,
    };
    // Shift the dark end of the ladder toward the configured background lightness.
    const weight: Record<Shade, number> = {
      50: 0, 100: 0, 200: 0, 300: 0.05, 400: 0.15, 500: 0.25,
      600: 0.4, 700: 0.6, 800: 0.75, 900: 0.9, 950: 1,
    };
    const delta = backgroundL - ladder[950];
    for (const shade of SHADES) {
      const l = clamp(ladder[shade] + delta * weight[shade], 0.08, 0.995);
      const c = Math.min(secC * profile[shade].factor, profile[shade].cap);
      scale[shade] = rgbToOklch(oklchToRgb({ l, c, h: secondary.h }));
    }
    return scale;
  }

  // Light mode: inverted ladder (dark shades = text, light shades = surfaces).
  const ladder: Record<Shade, number> = {
    50: 0.141, 100: 0.21, 200: 0.274, 300: 0.37, 400: 0.552, 500: 0.45,
    600: 0.552, 700: 0.871, 800: 0.92, 900: 0.97, 950: 0.985,
  };
  const lightCaps: Record<Shade, number> = {
    50: 0.03, 100: 0.03, 200: 0.026, 300: 0.024, 400: 0.02, 500: 0.02,
    600: 0.02, 700: 0.012, 800: 0.01, 900: 0.009, 950: 0.008,
  };
  for (const shade of SHADES) {
    const lightStep = ladder[shade] > 0.7;
    const c = Math.min(secC * (lightStep ? 0.22 : 0.5), lightCaps[shade]);
    scale[shade] = rgbToOklch(oklchToRgb({ l: ladder[shade], c, h: secondary.h }));
  }
  return scale;
}

/** Mix two sRGB colors (linear interpolation in sRGB). `t` = weight of `b`. */
export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp01(t);
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}
