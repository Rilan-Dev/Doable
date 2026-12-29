"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Loader2, Save, Upload, Rocket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { validateThemeColors, type ThemeColors, type ThemeExport, type ThemeMode } from "@orbin/shared";
import type { PlatformTheme } from "@orbin/shared";
import { ThemePreviewFrame } from "./theme-preview";
import type { ThemeDraft } from "./use-theme-management";

const COLOR_FIELDS: { key: keyof ThemeColors; label: string; hint: string }[] = [
  { key: "primaryColor", label: "Primary", hint: "Buttons, active navigation, interactions" },
  { key: "secondaryColor", label: "Secondary", hint: "Backgrounds, sidebars, panels" },
  { key: "accentColor", label: "Accent", hint: "Highlights, premium elements, AI indicators" },
];

export function draftFromTheme(theme: PlatformTheme | null): ThemeDraft {
  return {
    name: theme?.name ?? "",
    description: theme?.description ?? "",
    primaryColor: theme?.primaryColor ?? "#1D4ED8",
    secondaryColor: theme?.secondaryColor ?? "#0D1122",
    accentColor: theme?.accentColor ?? "#D4AF37",
    glassmorphismEnabled: theme?.glassmorphismEnabled ?? true,
  };
}

/**
 * Three-color theme editor. Exactly three visual inputs are configurable;
 * every other property is derived and shown in the isolated live preview.
 * The contrast report is computed continuously so accessibility problems are
 * visible before publishing.
 */
export function ThemeEditor({
  open,
  theme,
  busy,
  onSave,
  onPublish,
  onClose,
}: {
  open: boolean;
  theme: PlatformTheme | null;
  busy: boolean;
  onSave: (draft: ThemeDraft) => Promise<void>;
  onPublish: (draft: ThemeDraft) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ThemeDraft>(() => draftFromTheme(theme));
  const [previewMode, setPreviewMode] = useState<ThemeMode>("dark");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(draftFromTheme(theme));
      setError(null);
    }
  }, [open, theme]);

  const validation = useMemo(() => validateThemeColors(draft), [draft]);
  const nameValid = draft.name.trim().length > 0 && draft.name.trim().length <= 60;
  const canSubmit = validation.valid && nameValid && !busy;

  const update = <K extends keyof ThemeDraft>(key: K, value: ThemeDraft[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const submit = async (event: FormEvent, publish: boolean) => {
    event.preventDefault();
    if (!canSubmit) return;
    setError(null);
    try {
      if (publish) await onPublish(draft);
      else await onSave(draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save theme");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{theme ? `Edit ${theme.name}` : "Create theme"}</DialogTitle>
          <DialogDescription>
            Pick three colors. Orbin derives every surface, text color, border, gradient and shadow from them, including accessible contrast.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(event) => void submit(event, false)} className="grid gap-5 md:grid-cols-[minmax(0,320px)_1fr]" data-testid="theme-editor">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="theme-name">Name</Label>
              <Input
                id="theme-name"
                value={draft.name}
                maxLength={60}
                onChange={(event) => update("name", event.target.value)}
                placeholder="Royal Monarch"
                aria-invalid={!nameValid && draft.name.length > 0}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="theme-description">Description</Label>
              <Input
                id="theme-description"
                value={draft.description}
                maxLength={280}
                onChange={(event) => update("description", event.target.value)}
                placeholder="Optional note shown in the library"
              />
            </div>

            {COLOR_FIELDS.map((field) => {
              const value = draft[field.key];
              const invalid = !validation.valid && !!validation.errors[field.key];
              return (
                <div key={field.key} className="space-y-1.5">
                  <Label htmlFor={`theme-${field.key}`}>{field.label}</Label>
                  <p className="text-[11px] text-muted-foreground">{field.hint}</p>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      id={`theme-${field.key}-picker`}
                      value={value}
                      onChange={(event) => update(field.key, event.target.value.toUpperCase())}
                      className="h-9 w-12 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
                      aria-label={`${field.label} color picker`}
                      data-testid={`${field.key}-picker`}
                    />
                    <Input
                      id={`theme-${field.key}`}
                      value={value}
                      onChange={(event) => update(field.key, event.target.value.trim().toUpperCase())}
                      aria-invalid={invalid}
                      aria-describedby={invalid ? `theme-${field.key}-error` : undefined}
                      spellCheck={false}
                    />
                  </div>
                  {invalid && (
                    <p id={`theme-${field.key}-error`} className="text-xs text-destructive" role="alert">
                      {validation.errors[field.key]}
                    </p>
                  )}
                </div>
              );
            })}

            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={draft.glassmorphismEnabled}
                onChange={(event) => update("glassmorphismEnabled", event.target.checked)}
              />
              <span>
                <span className="font-medium text-foreground">Designed for Glassmorphism</span>
                <span className="block text-xs text-muted-foreground">
                  Applied platform-wide when this theme is activated. The global toggle can override it afterwards.
                </span>
              </span>
            </label>

            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-foreground">Live preview</p>
              <div className="flex rounded-md border border-border p-0.5" role="group" aria-label="Preview appearance">
                {(["dark", "light"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPreviewMode(mode)}
                    className={`rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                      previewMode === mode ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                    aria-pressed={previewMode === mode}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>
            <ThemePreviewFrame colors={draft} glassmorphismEnabled={draft.glassmorphismEnabled} mode={previewMode} compact />
          </div>

          <DialogFooter className="md:col-span-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="outline" disabled={!canSubmit} data-testid="save-theme">
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Save draft
            </Button>
            <Button type="button" disabled={!canSubmit} onClick={(event) => void submit(event, true)} data-testid="publish-theme">
              <Rocket className="mr-2 h-4 w-4" />
              Save &amp; publish
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Import a portable theme configuration (JSON). */
export function ThemeImportDialog({
  open,
  busy,
  onImport,
  onClose,
}: {
  open: boolean;
  busy: boolean;
  onImport: (data: ThemeExport) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setText("");
      setError(null);
    }
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setError("The pasted content is not valid JSON.");
      return;
    }
    try {
      await onImport(parsed as ThemeExport);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import theme</DialogTitle>
          <DialogDescription>Paste a theme configuration exported from Orbin.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-3">
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={9}
            spellCheck={false}
            className="w-full rounded-md border border-input bg-background p-3 font-mono text-xs text-foreground"
            placeholder='{"schema":1,"name":"…","primaryColor":"#1D4ED8","secondaryColor":"#0D1122","accentColor":"#D4AF37","glassmorphismEnabled":true}'
            aria-label="Theme JSON"
          />
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !text.trim()} data-testid="import-theme">
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
              Import
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
