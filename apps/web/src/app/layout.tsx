import type { Metadata } from "next";
import { BuildWatcher } from "@/components/build-watcher";
import "./globals.css";
import { TracingInit } from "@/components/tracing-init";
import { PlatformThemeProvider } from "@/providers/platform-theme-provider";
import { generateThemeTokens, themeStyleText } from "@orbin/shared/theme/index";
import { getServerPlatformTheme } from "@/lib/platform-theme-server";

// We DELIBERATELY do NOT use next/font/google here. next/font fetches font
// files from fonts.googleapis.com at build time, which breaks offline/firewalled
// installs (corporate proxies, region-blocked deploys, transient network
// flakes during docker build — observed on Hetzner during R3 cycle-A). The
// inline style below prefers Inter when present locally and falls back to the
// platform sans stack, so the app renders correctly with or without Inter.

// Opt entire app out of static generation. Pages use runtime env, per-user
// auth, and search params — static prerender fails without them at build time.
// Pair with app/global-error.tsx so Next stops synthesising the Pages-Router
// `<Html>` fallback that breaks pure App-Router apps under force-dynamic.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Orbin | Dream it. Do it. Done.",
  description:
    "Tell AI what you want to do and Orbin gets it done. From idea to deployed app in minutes.",
  keywords: ["AI", "app builder", "code generation", "full-stack", "no-code"],
  icons: {
    icon: [
      { url: "/icon", type: "image/png", sizes: "32x32" },
      { url: "/favicon.ico", sizes: "any" },
    ],
  },
};

/**
 * The administrator's published platform theme is resolved on the server for
 * every document and its CSS variables are inlined into `<head>`. Visitors
 * therefore receive the active theme in the initial HTML — no flash of a
 * previous theme, no rebuild and no reload when it changes. The browser's
 * dark/light/system preference remains a per-user accessibility setting.
 */
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const theme = await getServerPlatformTheme();
  const themeCss = themeStyleText(
    generateThemeTokens({
      primaryColor: theme.primaryColor,
      secondaryColor: theme.secondaryColor,
      accentColor: theme.accentColor,
      glassmorphismEnabled: theme.glassmorphismEnabled,
    }),
  );

  return (
    <html lang="en" data-glass={theme.glassmorphismEnabled ? "on" : "off"} suppressHydrationWarning>
      <head>
        <style id="orbin-platform-theme" dangerouslySetInnerHTML={{ __html: themeCss }} />
        <meta name="theme-color" content={theme.secondaryColor} data-orbin-theme="true" />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("orbin_theme")||"dark";var resolved=t==="system"?(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):t;var cl=document.documentElement.classList;cl.remove("dark","light");cl.add(resolved);document.documentElement.style.colorScheme=resolved;}catch(e){document.documentElement.classList.add("dark");}})()`,
          }}
        />
      </head>
      <BuildWatcher />
      <body
        className="font-sans antialiased"
        style={{ fontFamily: 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}
      >
        <PlatformThemeProvider initialTheme={theme}>
          <TracingInit />
          {children}
        </PlatformThemeProvider>
      </body>
    </html>
  );
}
