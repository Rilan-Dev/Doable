/**
 * Resolves the active published platform theme.
 *
 * The resolution is cached briefly in-process so the public endpoint and
 * server-side rendering are cheap. Any failure (fresh database, migration not
 * applied yet, connectivity) falls back to the built-in default theme so the
 * platform never renders without a valid appearance.
 */
import { sql } from "../db/index.js";
import { platformThemeQueries, type ActivePlatformThemeRow } from "@orbin/db";
import { DEFAULT_THEME_PRESET, type ActivePlatformTheme } from "@orbin/shared";

const themes = platformThemeQueries(sql);
const CACHE_TTL_MS = 2_000;

let cache: { value: ActivePlatformTheme; expiresAt: number } | null = null;

export function toActiveTheme(row: ActivePlatformThemeRow): ActivePlatformTheme {
  return {
    themeId: row.theme_id,
    name: row.name,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
    accentColor: row.accent_color,
    glassmorphismEnabled: row.glassmorphism_enabled,
    version: row.version,
    revision: row.settings_updated_at ? new Date(row.settings_updated_at).getTime() : row.version,
    publishedAt: new Date(row.published_at).toISOString(),
  };
}

/** Built-in appearance used before the first publish or when the database is unavailable. */
export function defaultActiveTheme(): ActivePlatformTheme {
  return {
    themeId: DEFAULT_THEME_PRESET.id,
    name: DEFAULT_THEME_PRESET.name,
    primaryColor: DEFAULT_THEME_PRESET.primaryColor,
    secondaryColor: DEFAULT_THEME_PRESET.secondaryColor,
    accentColor: DEFAULT_THEME_PRESET.accentColor,
    glassmorphismEnabled: DEFAULT_THEME_PRESET.glassmorphismEnabled,
    version: 0,
    revision: 0,
    publishedAt: "",
  };
}

export async function getActiveTheme(options: { bypassCache?: boolean } = {}): Promise<ActivePlatformTheme> {
  if (!options.bypassCache && cache && Date.now() < cache.expiresAt) return cache.value;
  let value: ActivePlatformTheme;
  try {
    const row = await themes.getActive();
    value = row ? toActiveTheme(row) : defaultActiveTheme();
  } catch {
    value = defaultActiveTheme();
  }
  cache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  return value;
}

/** Drop the cache after a publish so the next read observes the new theme immediately. */
export function invalidateActiveThemeCache(): void {
  cache = null;
}

/** Strong validator for the public theme endpoint. */
export function activeThemeEtag(theme: ActivePlatformTheme): string {
  return `"orbin-theme-${theme.version}-${theme.glassmorphismEnabled ? "glass" : "solid"}-${theme.revision}"`;
}
