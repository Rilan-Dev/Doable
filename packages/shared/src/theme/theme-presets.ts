import type { PlatformTheme, ThemeColors } from "./theme.types";

/** Theme preset without management metadata. */
export interface ThemePreset extends ThemeColors {
  id: string;
  name: string;
  description: string;
  /** Glass state the theme was designed for. */
  glassmorphismEnabled: boolean;
}

/**
 * The initial theme library. Administrators can create unlimited additional
 * themes; these presets are seeded into `platform_themes` by migration 108
 * and can be duplicated or archived like any other theme.
 */
export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: "cyber-terminal",
    name: "Cyber Terminal",
    description: "Cyan interaction color on a deep navy canvas with amber highlights.",
    primaryColor: "#06B6D4",
    secondaryColor: "#0B1120",
    accentColor: "#F59E0B",
    glassmorphismEnabled: true,
  },
  {
    id: "royal-sovereign",
    name: "Royal Sovereign",
    description: "Regal violet primary with imperial gold accents on midnight.",
    primaryColor: "#6320AC",
    secondaryColor: "#0B0C16",
    accentColor: "#D4AF37",
    glassmorphismEnabled: true,
  },
  {
    id: "royal-monarch",
    name: "Royal Monarch",
    description: "Royal blue, imperial midnight surfaces and imperial gold highlights.",
    primaryColor: "#1D4ED8",
    secondaryColor: "#0D1122",
    accentColor: "#D4AF37",
    glassmorphismEnabled: true,
  },
  {
    id: "serene-sanctuary",
    name: "Serene Sanctuary",
    description: "Muted teal with warm sand accents for a calm workspace.",
    primaryColor: "#508B8E",
    secondaryColor: "#161E21",
    accentColor: "#E4B184",
    glassmorphismEnabled: false,
  },
  {
    id: "aurora-meadow",
    name: "Aurora Meadow",
    description: "Bright teal interactions with a coral accent.",
    primaryColor: "#2DD4BF",
    secondaryColor: "#0D1513",
    accentColor: "#F97316",
    glassmorphismEnabled: true,
  },
  {
    id: "sunset-eclipse",
    name: "Sunset Eclipse",
    description: "Warm orange interactions with a soft violet accent.",
    primaryColor: "#F97316",
    secondaryColor: "#140E15",
    accentColor: "#A78BFA",
    glassmorphismEnabled: true,
  },
  {
    id: "amber-abyss",
    name: "Amber Abyss",
    description: "Deep amber primary and accents on a near-black canvas.",
    primaryColor: "#D97706",
    secondaryColor: "#080A0F",
    accentColor: "#F97316",
    glassmorphismEnabled: false,
  },
  {
    id: "cosmic-violet",
    name: "Cosmic Violet",
    description: "Indigo interactions with lilac highlights in deep space.",
    primaryColor: "#6366F1",
    secondaryColor: "#07080D",
    accentColor: "#A78BFA",
    glassmorphismEnabled: true,
  },
  {
    id: "crimson-eclipse",
    name: "Crimson Eclipse",
    description: "Crimson interactions with golden highlights.",
    primaryColor: "#F43F5E",
    secondaryColor: "#0A070D",
    accentColor: "#F59E0B",
    glassmorphismEnabled: true,
  },
  {
    id: "polar-night",
    name: "Polar Night",
    description: "Glacial blue on arctic darkness with an icy accent.",
    primaryColor: "#0284C7",
    secondaryColor: "#060A12",
    accentColor: "#93C5FD",
    glassmorphismEnabled: true,
  },
  {
    id: "electric-cobalt",
    name: "Electric Cobalt",
    description: "Cobalt interactions on pure black; designed for glass effects.",
    primaryColor: "#173FAD",
    secondaryColor: "#050505",
    accentColor: "#93C5FD",
    glassmorphismEnabled: true,
  },
  {
    id: "acid-velocity",
    name: "Acid Velocity",
    description: "Electric blue with a high-voltage lime accent.",
    primaryColor: "#1558C9",
    secondaryColor: "#030407",
    accentColor: "#D4FF24",
    glassmorphismEnabled: true,
  },
  {
    id: "crimson-forest",
    name: "Crimson Forest",
    description: "Deep crimson interactions on a forest-dark canvas.",
    primaryColor: "#A31C1B",
    secondaryColor: "#06110C",
    accentColor: "#171717",
    glassmorphismEnabled: false,
  },
];

/** Id of the preset used when no theme has been published yet. */
export const DEFAULT_THEME_ID = "royal-monarch";

export const DEFAULT_THEME_PRESET: ThemePreset =
  THEME_PRESETS.find((preset) => preset.id === DEFAULT_THEME_ID) ?? THEME_PRESETS[0]!;

export function isPresetId(id: string): boolean {
  return THEME_PRESETS.some((preset) => preset.id === id);
}

export function getPreset(id: string): ThemePreset | null {
  return THEME_PRESETS.find((preset) => preset.id === id) ?? null;
}

/**
 * Build the library rows seeded into the database. Management metadata is
 * filled in here so the migration and the application agree on defaults.
 */
export function presetThemeRows(): Omit<PlatformTheme, "createdBy" | "updatedBy" | "createdAt" | "updatedAt">[] {
  return THEME_PRESETS.map((preset) => ({
    id: preset.id,
    name: preset.name,
    description: preset.description,
    primaryColor: preset.primaryColor,
    secondaryColor: preset.secondaryColor,
    accentColor: preset.accentColor,
    glassmorphismEnabled: preset.glassmorphismEnabled,
    enabled: true,
    isPreset: true,
    version: 1,
  }));
}
