"use client";

import { Loader2, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Global Glassmorphism switch. One toggle for the entire platform: translucent
 * surfaces, ambient lighting, reflections and glow on shared surfaces. When
 * off, every surface renders solid and blur effects are removed.
 */
export function GlassToggle({
  enabled,
  busy,
  onChange,
}: {
  enabled: boolean;
  busy: boolean;
  onChange: (enabled: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-4">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-highlight-600/15">
        <Sparkles className="h-4 w-4 text-highlight" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">Global Glassmorphism</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Apply glass surfaces across the platform. Works with every theme; code editors and dense tables always stay solid.
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Global Glassmorphism"
        disabled={busy}
        onClick={() => onChange(!enabled)}
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
          enabled ? "bg-brand-600" : "bg-input",
        )}
        data-testid="glass-toggle"
        data-state={enabled ? "on" : "off"}
      >
        <span
          className={cn(
            "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
            enabled ? "translate-x-5" : "translate-x-1",
          )}
        />
        {busy ? <Loader2 className="absolute inset-0 m-auto h-3.5 w-3.5 animate-spin text-white" /> : null}
      </button>
    </div>
  );
}
