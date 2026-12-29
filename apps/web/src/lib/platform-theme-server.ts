import {
  DEFAULT_THEME_PRESET,
  type ActivePlatformTheme,
} from "@orbin/shared";

/**
 * Server-side resolution of the active platform theme for the root layout.
 *
 * Resolving before first paint means every visitor receives the administrator's
 * published theme in the initial HTML — no flash of a previous or default
 * theme, even before any client JavaScript runs. The result is cached briefly;
 * when the API is unreachable or returns something invalid the built-in default
 * theme is used so a page always renders with a complete appearance.
 */
const API_URL = (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4000").replace(/\/+$/, "");
const CACHE_TTL_MS = 5_000;
const FETCH_TIMEOUT_MS = 1_500;
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

let cache: { value: ActivePlatformTheme; expiresAt: number } | null = null;

export function defaultPlatformTheme(): ActivePlatformTheme {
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

/** Guard against malformed payloads: an invalid theme must never be applied. */
export function isActivePlatformTheme(value: unknown): value is ActivePlatformTheme {
  if (!value || typeof value !== "object") return false;
  const theme = value as Record<string, unknown>;
  return (
    typeof theme.themeId === "string" &&
    typeof theme.name === "string" &&
    typeof theme.primaryColor === "string" && HEX_RE.test(theme.primaryColor) &&
    typeof theme.secondaryColor === "string" && HEX_RE.test(theme.secondaryColor) &&
    typeof theme.accentColor === "string" && HEX_RE.test(theme.accentColor) &&
    typeof theme.glassmorphismEnabled === "boolean" &&
    typeof theme.version === "number" &&
    Number.isFinite(theme.version)
  );
}

export async function getServerPlatformTheme(): Promise<ActivePlatformTheme> {
  if (cache && Date.now() < cache.expiresAt) return cache.value;
  let value = defaultPlatformTheme();
  try {
    const res = await fetch(`${API_URL}/platform/theme`, {
      cache: "no-store",
      headers: { Accept: "application/json", "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.ok) {
      const payload: unknown = await res.json();
      if (isActivePlatformTheme(payload)) {
        value = {
          ...payload,
          revision: typeof payload.revision === "number" && Number.isFinite(payload.revision) ? payload.revision : payload.version,
        };
      }
    }
  } catch {
    // API unreachable — fall through to the default theme.
  }
  cache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  return value;
}
