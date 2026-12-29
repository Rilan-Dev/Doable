import {
  generateThemeTokens,
  themeStyleText,
  type ActivePlatformTheme,
} from "@orbin/shared/theme/index";
import { getStoredTokens } from "./api-core";
import { isActivePlatformTheme } from "./platform-theme-server";

/**
 * Client-side helpers for applying the active platform theme.
 *
 * The root layout injects the server-resolved theme as `<style id="orbin-platform-theme">`
 * before first paint. Later updates (live synchronization, revalidation on focus)
 * regenerate the variables with the same deterministic engine and rewrite that
 * style element — a single DOM write for ~260 CSS variables, well under the
 * 50 ms local-application target.
 */
export const THEME_STYLE_ID = "orbin-platform-theme";
export const THEME_CHANNEL = "orbin-platform-theme";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/** Identity of a theme configuration; used to skip no-op updates. */
export function themeKey(theme: ActivePlatformTheme): string {
  return `${theme.revision}|${theme.version}|${theme.primaryColor}|${theme.secondaryColor}|${theme.accentColor}|${theme.glassmorphismEnabled ? 1 : 0}`;
}

/** Generate the complete stylesheet for a theme (both appearance modes). */
export function platformThemeCss(theme: ActivePlatformTheme): string {
  return themeStyleText(
    generateThemeTokens({
      primaryColor: theme.primaryColor,
      secondaryColor: theme.secondaryColor,
      accentColor: theme.accentColor,
      glassmorphismEnabled: theme.glassmorphismEnabled,
    }),
  );
}

/** Write the theme's variables and Glassmorphism switch to the document. */
export function applyPlatformTheme(theme: ActivePlatformTheme): void {
  if (typeof document === "undefined") return;
  const css = platformThemeCss(theme);
  let style = document.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement("style");
    style.id = THEME_STYLE_ID;
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
  document.documentElement.setAttribute("data-glass", theme.glassmorphismEnabled ? "on" : "off");
  const color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"][data-orbin-theme]');
  if (color) color.content = theme.secondaryColor;
  updateFavicon(theme.primaryColor);
}

let faviconColor: string | null = null;

/** Draw the brand mark in the active primary color so the browser tab follows the theme. */
function updateFavicon(primaryColor: string): void {
  if (faviconColor === primaryColor || typeof document === "undefined") return;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/png"]');
  if (!link) return;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return;
  const radius = size * 0.25;
  context.fillStyle = primaryColor;
  context.beginPath();
  context.roundRect(0, 0, size, size, radius);
  context.fill();
  context.fillStyle = "#ffffff";
  context.font = `700 ${size * 0.62}px Inter, system-ui, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText("O", size / 2, size * 0.54);
  link.href = canvas.toDataURL("image/png");
  faviconColor = primaryColor;
}

/** Fetch the active theme from the public endpoint. Returns null when unavailable or invalid. */
export async function fetchActiveTheme(): Promise<ActivePlatformTheme | null> {
  try {
    const res = await fetch(`${API_URL}/platform/theme`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const payload: unknown = await res.json();
    if (!isActivePlatformTheme(payload)) return null;
    return {
      ...payload,
      revision: typeof payload.revision === "number" && Number.isFinite(payload.revision) ? payload.revision : payload.version,
    };
  } catch {
    return null;
  }
}

/**
 * Subscribe to platform-wide theme notifications over the existing WebSocket
 * service. Returns an unsubscribe function. The connection is best-effort:
 * anonymous visitors never connect, and failures back off without affecting
 * the page — focus/visibility revalidation covers missed events.
 */
export function subscribeToThemeUpdates(onTheme: (theme: ActivePlatformTheme) => void): () => void {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") return () => {};
  const wsUrl = process.env.NEXT_PUBLIC_WS_URL;
  if (!wsUrl) return () => {};
  if (window.location.protocol === "https:" && !wsUrl.startsWith("wss://")) return () => {};

  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let stopped = false;

  function schedule() {
    if (stopped) return;
    const delay = Math.min(30_000, 1000 * 2 ** attempt);
    attempt = Math.min(attempt + 1, 5);
    retryTimer = setTimeout(connect, delay);
  }

  function connect() {
    if (stopped) return;
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      // Not signed in: the WebSocket service authenticates with the access token.
      schedule();
      return;
    }
    try {
      socket = new WebSocket(`${wsUrl}?token=${encodeURIComponent(accessToken)}`);
    } catch {
      schedule();
      return;
    }
    socket.addEventListener("open", () => {
      attempt = 0;
    });
    socket.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as { type?: string; theme?: unknown };
        if (msg.type === "platform:theme-updated" && isActivePlatformTheme(msg.theme)) {
          onTheme(msg.theme);
        }
      } catch {
        // Ignore malformed frames.
      }
    });
    socket.addEventListener("close", () => {
      socket = null;
      schedule();
    });
    socket.addEventListener("error", () => {
      socket?.close();
    });
  }

  connect();
  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    socket?.close();
  };
}
