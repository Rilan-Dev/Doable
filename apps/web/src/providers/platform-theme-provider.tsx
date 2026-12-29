"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ActivePlatformTheme } from "@orbin/shared";
import {
  THEME_CHANNEL,
  applyPlatformTheme,
  fetchActiveTheme,
  subscribeToThemeUpdates,
  themeKey,
} from "@/lib/platform-theme";

export interface PlatformThemeContextValue {
  /** The active published platform theme. */
  theme: ActivePlatformTheme;
  /** Revalidate against the API and apply any newer configuration. */
  refresh: () => Promise<void>;
  /** Apply a configuration immediately (used after an administrator publishes). */
  apply: (theme: ActivePlatformTheme) => void;
}

export const PlatformThemeContext = createContext<PlatformThemeContextValue | null>(null);

const REVALIDATE_INTERVAL_MS = 60_000;

/**
 * Global platform theme provider.
 *
 * The server resolves the active theme and injects its CSS variables before
 * first paint (see app/layout.tsx). This provider keeps every connected client
 * in step with the administrator's published theme:
 *   - WebSocket notification from the platform (sub-second when connected)
 *   - BroadcastChannel so all tabs of the same browser switch together
 *   - revalidation on window focus, tab visibility, network reconnect and a
 *     slow interval while visible, for clients that missed the notification
 * All paths converge on the same deterministic engine as the server.
 */
export function PlatformThemeProvider({
  initialTheme,
  children,
}: {
  initialTheme: ActivePlatformTheme;
  children: ReactNode;
}) {
  const [theme, setTheme] = useState<ActivePlatformTheme>(initialTheme);
  const themeRef = useRef<ActivePlatformTheme>(initialTheme);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const apply = useCallback((next: ActivePlatformTheme) => {
    if (themeKey(next) === themeKey(themeRef.current)) return;
    themeRef.current = next;
    applyPlatformTheme(next);
    setTheme(next);
    channelRef.current?.postMessage(next);
  }, []);

  const refresh = useCallback(async () => {
    const latest = await fetchActiveTheme();
    if (latest) apply(latest);
  }, [apply]);

  // Keep the document in sync whenever the theme object changes.
  useEffect(() => {
    applyPlatformTheme(theme);
  }, [theme]);

  // Server-side rendering resolves the theme through a short-lived cache, so a
  // page loaded moments after a publish can carry the previous theme. One
  // revalidation right after hydration converges new visitors immediately.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(THEME_CHANNEL);
    channelRef.current = channel;
    channel.onmessage = (event) => {
      const next = event.data as ActivePlatformTheme;
      if (next && typeof next === "object" && typeof next.revision === "number") {
        if (next.revision >= themeRef.current.revision) apply(next);
      }
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [apply]);

  useEffect(() => {
    const unsubscribe = subscribeToThemeUpdates((next) => {
      if (next.revision >= themeRef.current.revision) apply(next);
    });
    return unsubscribe;
  }, [apply]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    const revalidate = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const startInterval = () => {
      if (interval === null) interval = setInterval(revalidate, REVALIDATE_INTERVAL_MS);
    };
    const stopInterval = () => {
      if (interval !== null) {
        clearInterval(interval);
        interval = null;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        revalidate();
        startInterval();
      } else {
        stopInterval();
      }
    };
    window.addEventListener("focus", revalidate);
    window.addEventListener("online", revalidate);
    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "visible") startInterval();
    return () => {
      window.removeEventListener("focus", revalidate);
      window.removeEventListener("online", revalidate);
      document.removeEventListener("visibilitychange", onVisibility);
      stopInterval();
    };
  }, [refresh]);

  const value = useMemo(() => ({ theme, refresh, apply }), [theme, refresh, apply]);
  return <PlatformThemeContext.Provider value={value}>{children}</PlatformThemeContext.Provider>;
}

export function usePlatformTheme(): PlatformThemeContextValue {
  const ctx = useContext(PlatformThemeContext);
  if (!ctx) {
    throw new Error("usePlatformTheme must be used within PlatformThemeProvider");
  }
  return ctx;
}
