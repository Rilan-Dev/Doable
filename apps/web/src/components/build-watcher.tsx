"use client";

import { useEffect } from "react";

/**
 * Reload the tab once the server is running a newer build than the one this
 * tab loaded. Long-lived tabs keep yesterday's JavaScript alive indefinitely —
 * the standing source of "the fix still isn't there" reports. The check runs
 * on an interval and whenever the tab becomes visible again (a returning
 * user), and never reloads while an AI turn is streaming or the tab is hidden.
 */
export function BuildWatcher() {
  useEffect(() => {
    let boot: string | null = null;
    let reloadPending = false;

    const check = async (): Promise<void> => {
      try {
        // /version (NOT /api/version — caddy strips /api/* to the Hono api,
        // so an /api/version page route would be unreachable).
        const res = await fetch("/version", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { boot?: string };
        if (!data.boot) return;
        if (boot === null) {
          boot = data.boot;
          return;
        }
        if (data.boot !== boot) reloadPending = true;
      } catch {
        /* offline or old deployment — try again on the next tick */
      }
    };

    const maybeReload = (): void => {
      if (!reloadPending) return;
      if (typeof document === "undefined" || document.visibilityState !== "visible") return;
      if ((window as unknown as { __orbinBusy?: boolean }).__orbinBusy) return;
      window.location.reload();
    };

    void check();
    const timer = setInterval(() => {
      void check().then(maybeReload);
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void check().then(maybeReload);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return null;
}
