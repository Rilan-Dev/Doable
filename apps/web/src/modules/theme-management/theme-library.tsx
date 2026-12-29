"use client";

import { Archive, Copy, Download, Eye, Pencil, RotateCcw, Sparkles, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PlatformTheme, ThemeColors } from "@orbin/shared";
import { cn } from "@/lib/utils";

export function ThemeSwatches({ colors, size = "md" }: { colors: ThemeColors; size?: "sm" | "md" }) {
  const dims = size === "sm" ? "h-4 w-4" : "h-6 w-6";
  return (
    <span className={cn("inline-flex items-center -space-x-1.5", size === "sm" && "-space-x-1")} aria-hidden="true">
      {[colors.primaryColor, colors.secondaryColor, colors.accentColor].map((color, index) => (
        <span
          key={`${color}-${index}`}
          className={cn("rounded-full border-2 border-card shadow-sm", dims)}
          style={{ backgroundColor: color }}
        />
      ))}
    </span>
  );
}

/**
 * Theme library: every saved theme with its three colors, Glassmorphism
 * preference and management actions. Presets and custom themes are managed
 * identically; archived themes are hidden unless requested.
 */
export function ThemeLibrary({
  themes,
  activeThemeId,
  busyId,
  onActivate,
  onEdit,
  onDuplicate,
  onArchive,
  onRestore,
  onExport,
  onPreview,
  onCreate,
}: {
  themes: PlatformTheme[];
  activeThemeId: string | null;
  busyId: string | null;
  onActivate: (theme: PlatformTheme) => void;
  onEdit: (theme: PlatformTheme) => void;
  onDuplicate: (theme: PlatformTheme) => void;
  onArchive: (theme: PlatformTheme) => void;
  onRestore: (theme: PlatformTheme) => void;
  onExport: (theme: PlatformTheme) => void;
  onPreview: (theme: PlatformTheme) => void;
  onCreate: () => void;
}) {
  return (
    <div className="space-y-3" data-testid="theme-library">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-foreground">Theme library</h2>
          <p className="text-xs text-muted-foreground">
            {themes.length} saved theme{themes.length === 1 ? "" : "s"}. The active theme is applied across every Orbin module.
          </p>
        </div>
        <Button size="sm" onClick={onCreate} data-testid="create-theme">
          Create theme
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {themes.map((theme) => {
          const active = theme.id === activeThemeId && theme.enabled;
          const archived = !theme.enabled;
          const busy = busyId === theme.id;
          return (
            <div
              key={theme.id}
              className={cn(
                "flex flex-col gap-3 rounded-lg border bg-card p-4 transition-colors",
                active ? "border-brand-500" : "border-border",
                archived && "opacity-70",
              )}
              data-testid="theme-card"
              data-theme-id={theme.id}
              data-active={active ? "true" : "false"}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{theme.name}</p>
                  <p className="mt-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">
                    {theme.isPreset ? "Preset" : "Custom"}
                    {theme.glassmorphismEnabled ? " · Designed for glass" : ""}
                  </p>
                </div>
                <ThemeSwatches colors={theme} />
              </div>

              {/* Palette strip */}
              <div className="flex h-8 overflow-hidden rounded-md border border-border" aria-hidden="true">
                <span className="flex-[3]" style={{ backgroundColor: theme.primaryColor }} />
                <span className="flex-[4]" style={{ backgroundColor: theme.secondaryColor }} />
                <span className="flex-[2]" style={{ backgroundColor: theme.accentColor }} />
              </div>

              <div className="mt-auto flex flex-wrap items-center gap-1">
                {active ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-brand-600/15 px-2 py-1 text-xs font-medium text-brand-500" data-testid="active-badge">
                    <Check className="h-3 w-3" /> Active
                  </span>
                ) : archived ? (
                  <Button size="sm" variant="outline" className="h-8 rounded-md" disabled={busy} onClick={() => onRestore(theme)}>
                    <RotateCcw className="mr-1 h-3 w-3" /> Restore
                  </Button>
                ) : (
                  <Button size="sm" className="h-8 rounded-md" disabled={busy} onClick={() => onActivate(theme)} data-testid="activate-theme">
                    Activate
                  </Button>
                )}
                {!archived && (
                  <>
                    <Button size="sm" variant="outline" className="h-8 w-8 rounded-md p-0" disabled={busy} onClick={() => onEdit(theme)} aria-label={`Edit ${theme.name}`}>
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 w-8 rounded-md p-0" disabled={busy} onClick={() => onDuplicate(theme)} aria-label={`Duplicate ${theme.name}`}>
                      <Copy className="h-3 w-3" />
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 w-8 rounded-md p-0" disabled={busy} onClick={() => onPreview(theme)} aria-label={`Preview ${theme.name}`} title="Preview">
                      <Eye className="h-3 w-3" />
                    </Button>
                  </>
                )}
                <Button size="sm" variant="outline" className="h-8 w-8 rounded-md p-0" disabled={busy} onClick={() => onExport(theme)} aria-label={`Export ${theme.name}`}>
                  <Download className="h-3 w-3" />
                </Button>
                {!archived && (
                  <Button size="sm" variant="ghost" className="h-8 rounded-md text-muted-foreground hover:text-destructive" disabled={busy || active} onClick={() => onArchive(theme)} aria-label={`Archive ${theme.name}`} title={active ? "The active theme cannot be archived" : "Archive"}>
                    <Archive className="h-3 w-3" />
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {themes.length === 0 && (
        <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          <Sparkles className="mx-auto mb-2 h-5 w-5" />
          No themes here yet. Create one with three colors.
        </div>
      )}
    </div>
  );
}
