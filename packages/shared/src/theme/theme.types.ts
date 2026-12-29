/**
 * Shared contracts for the Orbin dynamic theme engine.
 *
 * A platform theme is defined by exactly three configurable colors. Every
 * other visual property (surfaces, text, borders, gradients, shadows) is
 * derived deterministically by the engine in `theme-engine.ts`.
 */

/** The three administrator-configured colors of a theme. */
export interface ThemeColors {
  /** Interaction palette: branding, buttons, active navigation. `#RRGGBB`. */
  primaryColor: string;
  /** Surface palette: backgrounds, sidebars, panels. `#RRGGBB`. */
  secondaryColor: string;
  /** Highlight palette: premium elements, AI indicators, selected states. `#RRGGBB`. */
  accentColor: string;
}

/** Resolved appearance modes. Both are generated from the same three colors. */
export type ThemeMode = "dark" | "light";

/** Supported glass states. */
export type GlassState = "on" | "off";

/**
 * A saved theme in the library. Presets ship with the platform; custom
 * themes are created by administrators. Both are unlimited in number.
 */
export interface PlatformTheme extends ThemeColors {
  id: string;
  name: string;
  description: string | null;
  /** The glass state this theme was designed for. Applied globally on activation. */
  glassmorphismEnabled: boolean;
  /** Archived themes stay in the library but cannot be activated. */
  enabled: boolean;
  /** True for the built-in presets. */
  isPreset: boolean;
  /** Number of times this theme has been published. */
  version: number;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Global platform appearance settings (single row). */
export interface PlatformThemeSettings {
  activeThemeId: string | null;
  activeVersionId: string | null;
  glassmorphismEnabled: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** An immutable snapshot of a published configuration. */
export interface PlatformThemeVersion {
  id: string;
  /** Monotonic publish number across the whole platform. */
  version: number;
  themeId: string;
  name: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  glassmorphismEnabled: boolean;
  note: string | null;
  publishedBy: string | null;
  publishedAt: string;
}

/**
 * The active published configuration. This is the only shape exposed
 * publicly; management metadata never leaves the admin endpoints.
 */
export interface ActivePlatformTheme extends ThemeColors {
  themeId: string;
  name: string;
  glassmorphismEnabled: boolean;
  /** Platform-wide publish number; changes on every publish or rollback. */
  version: number;
  /**
   * Monotonic change marker (epoch milliseconds of the last settings update).
   * Changes on publish, rollback and Glassmorphism toggles; clients compare it
   * to decide whether to re-apply a theme.
   */
  revision: number;
  publishedAt: string;
}

/** Flat map of CSS custom property name → value (without `var()`). */
export type ThemeVariables = Record<string, string>;

/** CSS variables for both resolved appearance modes. */
export interface ThemeTokens {
  light: ThemeVariables;
  dark: ThemeVariables;
}

/** Input accepted by the token engine. */
export interface ThemeEngineInput extends ThemeColors {
  glassmorphismEnabled: boolean;
}

/** Contrast report entry for one foreground/background token pair. */
export interface ContrastCheck {
  id: string;
  mode: ThemeMode;
  label: string;
  foregroundToken: string;
  backgroundToken: string;
  ratio: number;
  required: number;
  passes: boolean;
}

export interface ContrastReport {
  passes: boolean;
  checks: ContrastCheck[];
}

/** Result of validating and generating a preview for a theme configuration. */
export interface ThemePreview {
  colors: ThemeColors;
  glassmorphismEnabled: boolean;
  tokens: ThemeTokens;
  css: string;
  contrast: ContrastReport;
}

/** Portable theme configuration used by import/export. */
export interface ThemeExport {
  schema: 1;
  name: string;
  description: string | null;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  glassmorphismEnabled: boolean;
}

/** Shape of the CSS emitted for a theme. */
export interface ThemeCss {
  /** Variables for `:root` (light mode). */
  light: string;
  /** Variables for `.dark`. */
  dark: string;
}
