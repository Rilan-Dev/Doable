"use client";

import { useMemo, useState, type CSSProperties } from "react";
import {
  generateThemeTokens,
  validateThemeContrast,
  type ThemeColors,
  type ThemeMode,
  type ThemeVariables,
} from "@orbin/shared/theme/index";
import { Bell, Bot, Check, Folder, Home, Layers, Search, Settings, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Isolated live preview of a theme configuration.
 *
 * Tokens are generated with the same engine the server uses and scoped to
 * this container through inline CSS variables, so the surrounding platform
 * keeps its own appearance while an administrator experiments. The mock is
 * limited to shared surfaces (sidebar, cards, composer, buttons, inputs) and
 * never includes code editors or dense tables, which stay non-glass.
 */
export function ThemePreviewFrame({
  colors,
  glassmorphismEnabled,
  mode,
  className,
  compact = false,
}: {
  colors: ThemeColors;
  glassmorphismEnabled: boolean;
  mode: ThemeMode;
  className?: string;
  compact?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const variables = useMemo(() => {
    const tokens = generateThemeTokens({ ...colors, glassmorphismEnabled });
    const vars: Record<string, string> = { ...tokens.light, ...tokens.dark, ...tokens[mode] };
    const style: Record<string, string> = {};
    for (const [name, value] of Object.entries(vars as ThemeVariables)) style[name] = value;
    return style;
  }, [colors, glassmorphismEnabled, mode]);

  const report = useMemo(() => {
    const tokens = generateThemeTokens({ ...colors, glassmorphismEnabled });
    return validateThemeContrast(tokens);
  }, [colors, glassmorphismEnabled]);

  const failed = report.checks.filter((check) => !check.passes);

  return (
    <div
      className={cn("theme-preview rounded-xl border border-border overflow-hidden", className)}
      data-testid="theme-preview"
      data-mode={mode}
      data-glass={glassmorphismEnabled ? "on" : "off"}
      style={variables}
    >
      <div
        className={cn(
          "flex text-left transition-colors",
          mode === "dark" ? "dark" : "light",
          glassmorphismEnabled ? "glass-ambient" : "",
        )}
        style={{
          minHeight: compact ? 220 : 320,
          backgroundColor: "hsl(var(--background))",
          color: "hsl(var(--foreground))",
          colorScheme: mode,
        }}
      >
        {/* Sidebar */}
        <aside
          className="flex w-36 shrink-0 flex-col gap-1 border-r p-3 glass-sidebar"
          style={{ borderColor: "hsl(var(--sidebar-border))" }}
        >
          <div className="mb-2 flex items-center gap-2">
            <span
              className="flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold"
              style={{ background: "hsl(var(--brand-600))", color: "hsl(var(--primary-foreground))" }}
            >
              O
            </span>
            <span className="text-xs font-semibold">Orbin</span>
          </div>
          {[
            { icon: Home, label: "Dashboard", active: true },
            { icon: Folder, label: "Projects" },
            { icon: Layers, label: "Templates" },
            { icon: Settings, label: "Settings" },
          ].map((item) => (
            <div
              key={item.label}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[11px]"
              style={
                item.active
                  ? { background: "hsl(var(--sidebar-accent))", color: "hsl(var(--accent-foreground))" }
                  : { color: "hsl(var(--sidebar-muted-foreground))" }
              }
            >
              <item.icon className="h-3 w-3" style={item.active ? { color: "hsl(var(--brand-500))" } : undefined} />
              {item.label}
            </div>
          ))}
          <div className="mt-auto rounded-md p-2" style={{ background: "hsl(var(--muted))" }}>
            <div className="mb-1 h-1 w-full rounded-full" style={{ background: "hsl(var(--border))" }}>
              <div className="h-1 rounded-full" style={{ width: "62%", background: "hsl(var(--brand-500))" }} />
            </div>
            <span className="text-[10px]" style={{ color: "hsl(var(--muted-foreground))" }}>
              Credits · 62%
            </span>
          </div>
        </aside>

        {/* Main */}
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold">Good afternoon</p>
              <p className="text-[11px]" style={{ color: "hsl(var(--muted-foreground))" }}>
                What would you like to build today?
              </p>
            </div>
            <span className="flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium"
                style={{ borderColor: "hsl(var(--highlight) / 0.4)", color: "hsl(var(--highlight))" }}
              >
                <Sparkles className="h-3 w-3" /> Pro
              </span>
              <span className="relative flex h-7 w-7 items-center justify-center rounded-full border" style={{ borderColor: "hsl(var(--border))" }}>
                <Bell className="h-3.5 w-3.5" style={{ color: "hsl(var(--muted-foreground))" }} />
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full" style={{ background: "hsl(var(--highlight))" }} />
              </span>
            </span>
          </div>

          {/* Composer */}
          <div
            className={cn("rounded-xl border p-2.5 transition-shadow glass-composer", focused && "ring-2")}
            style={{ borderColor: focused ? "hsl(var(--ring))" : "hsl(var(--border))", boxShadow: focused && glassmorphismEnabled ? "var(--shadow-highlight-glow)" : undefined }}
            onClick={() => setFocused(true)}
          >
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4" style={{ color: "hsl(var(--ai-accent))" }} />
              <input
                className="min-w-0 flex-1 bg-transparent text-[11px] outline-none"
                style={{ color: "hsl(var(--foreground))" }}
                placeholder="Describe the app you want to build…"
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                aria-label="Preview prompt"
              />
              <button
                type="button"
                className="rounded-md px-2 py-1 text-[10px] font-medium"
                style={{ background: "hsl(var(--primary))", color: "hsl(var(--primary-foreground))" }}
              >
                Build
              </button>
            </div>
          </div>

          {/* Cards */}
          <div className={cn("grid gap-3", compact ? "grid-cols-2" : "grid-cols-3")}>
            {[
              { label: "Active projects", value: "12" },
              { label: "Deploys this week", value: "8" },
              ...(compact ? [] : [{ label: "Team members", value: "5" }]),
            ].map((stat) => (
              <div key={stat.label} className="rounded-lg border p-2.5 glass-card" style={{ borderColor: "hsl(var(--border))" }}>
                <p className="text-[10px]" style={{ color: "hsl(var(--muted-foreground))" }}>
                  {stat.label}
                </p>
                <p className="text-base font-semibold">{stat.value}</p>
              </div>
            ))}
          </div>

          {/* Row with status + actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] font-medium glass-button"
              style={{ background: "hsl(var(--brand-600))", color: "hsl(var(--primary-foreground))" }}
            >
              <Check className="h-3 w-3" /> Primary action
            </button>
            <button
              type="button"
              className="rounded-md border px-2.5 py-1 text-[10px] font-medium"
              style={{ borderColor: "hsl(var(--input))", color: "hsl(var(--foreground))" }}
            >
              Secondary
            </button>
            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]" style={{ background: "hsl(var(--success) / 0.15)", color: "hsl(var(--success))" }}>
              ● Deployed
            </span>
            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]" style={{ background: "hsl(var(--warning) / 0.15)", color: "hsl(var(--warning))" }}>
              ● Queued
            </span>
            <span className="ml-auto flex items-center gap-1 rounded-md border px-2 py-1 text-[10px]" style={{ borderColor: "hsl(var(--input))", color: "hsl(var(--muted-foreground))" }}>
              <Search className="h-3 w-3" /> Search
            </span>
          </div>
        </div>
      </div>
      {!report.passes && failed.length > 0 && (
        <p className="px-3 py-2 text-xs text-destructive" role="alert">
          {failed.length} contrast check{failed.length > 1 ? "s" : ""} below WCAG AA in {mode} mode.
        </p>
      )}
    </div>
  );
}
