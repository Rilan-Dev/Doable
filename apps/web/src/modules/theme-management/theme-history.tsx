"use client";

import { Check, History, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PlatformThemeVersion } from "@orbin/shared";
import { ThemeSwatches } from "./theme-library";

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Immutable publish history. Every row is a snapshot of a published
 * configuration; activating an older snapshot restores that appearance.
 */
export function ThemeHistory({
  versions,
  activeVersionId,
  busyId,
  onRollback,
}: {
  versions: PlatformThemeVersion[];
  activeVersionId: string | null;
  busyId: string | null;
  onRollback: (version: PlatformThemeVersion) => void;
}) {
  return (
    <div className="space-y-3" data-testid="theme-history">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <History className="h-4 w-4 text-brand-400" /> Version history
        </h2>
        <p className="text-xs text-muted-foreground">Every published configuration is kept. Roll back to restore a previous appearance.</p>
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        {versions.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing has been published yet.</p>
        )}
        {versions.map((version) => {
          const active = version.id === activeVersionId;
          const busy = busyId === version.id;
          return (
            <div
              key={version.id}
              className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 last:border-b-0"
              data-testid="theme-version"
              data-active={active ? "true" : "false"}
            >
              <span className="w-14 shrink-0 text-xs font-medium tabular-nums text-muted-foreground">v{version.version}</span>
              <ThemeSwatches
                colors={{ primaryColor: version.primaryColor, secondaryColor: version.secondaryColor, accentColor: version.accentColor }}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-foreground">
                  {version.name}
                  {version.note ? <span className="ml-2 text-xs text-muted-foreground">· {version.note}</span> : null}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {formatDate(version.publishedAt)} · {version.glassmorphismEnabled ? "Glass on" : "Glass off"}
                </p>
              </div>
              {active ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-brand-600/15 px-2 py-1 text-xs font-medium text-brand-500">
                  <Check className="h-3 w-3" /> Live
                </span>
              ) : (
                <Button size="sm" variant="outline" className="h-8 rounded-md" disabled={busy} onClick={() => onRollback(version)} data-testid="rollback-theme">
                  <RotateCcw className="mr-1 h-3 w-3" /> Roll back
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
