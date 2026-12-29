"use client";

import { useCallback, useState } from "react";
import { AlertTriangle, Check, Eye, EyeOff, History, Loader2, Plus, RotateCcw, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PlatformTheme, ThemeExport, ThemeMode } from "@orbin/shared";
import { usePlatformTheme } from "@/providers/platform-theme-provider";
import { ThemeLibrary, ThemeSwatches } from "./theme-library";
import { ThemeEditor, ThemeImportDialog } from "./theme-editor";
import { ThemeHistory } from "./theme-history";
import { GlassToggle } from "./glass-toggle";
import { ThemePreviewFrame } from "./theme-preview";
import { useThemeManagement } from "./use-theme-management";

function downloadTheme(theme: PlatformTheme, data: ThemeExport): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${theme.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.orbin-theme.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Platform Admin → Appearance → Theme Management.
 *
 * Create, customize, preview, publish and roll back platform themes from
 * exactly three colors plus the global Glassmorphism toggle.
 */
export function ThemeManagementPanel() {
  const management = useThemeManagement();
  const { theme: activeTheme } = usePlatformTheme();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<PlatformTheme | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [preview, setPreview] = useState<{ theme: PlatformTheme } | null>(null);
  const [previewMode, setPreviewMode] = useState<ThemeMode>("dark");

  const openCreate = useCallback(() => {
    setEditing(null);
    setEditorOpen(true);
  }, []);

  const openEdit = useCallback((theme: PlatformTheme) => {
    setEditing(theme);
    setEditorOpen(true);
  }, []);

  // `run` already surfaces the message in the panel's error banner.
  const handleError = useCallback(() => {}, []);

  const activate = (theme: PlatformTheme) =>
    management.run(theme.id, () => management.publish(theme.id), `${theme.name} is now live across the platform`).catch(handleError);

  const save = async (draft: Parameters<typeof management.saveTheme>[1]) => {
    const saved = await management.saveTheme(editing?.id ?? null, draft);
    setEditorOpen(false);
    management.setNotice(`${saved.name} saved`);
    setEditing(saved);
  };

  const publishDraft = async (draft: Parameters<typeof management.saveTheme>[1]) => {
    const saved = await management.saveTheme(editing?.id ?? null, draft);
    await management.run(saved.id, () => management.publish(saved.id, { glassmorphismEnabled: draft.glassmorphismEnabled }), `${saved.name} is now live across the platform`);
    setEditorOpen(false);
    setEditing(saved);
  };

  const exportTheme = (theme: PlatformTheme) =>
    management
      .run(`export:${theme.id}`, async () => {
        const { apiExportTheme } = await import("@/lib/api-themes");
        const result = await apiExportTheme(theme.id);
        downloadTheme(theme, result.data);
      }, `Exported ${theme.name}`)
      .catch(handleError);

  const archive = (theme: PlatformTheme) => {
    if (!window.confirm(`Archive "${theme.name}"? It stays in the library and can be restored later.`)) return;
    management.run(theme.id, () => management.archive(theme.id), `${theme.name} archived`).catch(handleError);
  };

  const restore = (theme: PlatformTheme) =>
    management.run(theme.id, () => management.restore(theme.id), `${theme.name} restored`).catch(handleError);

  const duplicate = (theme: PlatformTheme) =>
    management
      .run(theme.id, async () => {
        const copy = await management.duplicate(theme.id);
        setEditing(copy);
        setEditorOpen(true);
      })
      .catch(handleError);

  const rollback = (version: { id: string; name: string; version: number }) => {
    if (!window.confirm(`Roll back to version ${version.version} (${version.name})? Connected users update immediately.`)) return;
    management.run(version.id, () => management.rollback(version.id), `Restored version ${version.version}`).catch(handleError);
  };

  const reset = () => {
    if (!window.confirm("Reset the platform to the default appearance?")) return;
    management.run("reset", () => management.reset(), "Default appearance restored").catch(handleError);
  };

  const glassBusy = management.busyId === "glass";

  return (
    <div className="space-y-6" data-testid="theme-management">
      {/* Currently published */}
      <section className="rounded-lg border border-border bg-card p-4" data-testid="active-theme-card">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex-1 min-w-0">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Currently published theme</p>
            <div className="mt-1 flex items-center gap-3">
              <h2 className="text-lg font-semibold text-foreground" data-testid="active-theme-name">
                {activeTheme.name}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-md bg-brand-600/15 px-2 py-0.5 text-xs font-medium text-brand-500">
                <Check className="h-3 w-3" /> Active
              </span>
              <span className="text-xs text-muted-foreground">
                Version {activeTheme.version > 0 ? activeTheme.version : "default"}
                {activeTheme.glassmorphismEnabled ? " · Glass on" : " · Glass off"}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Applied across all platform modules. Changes take effect without a rebuild or reload.</p>
          </div>
          <ThemeSwatches colors={activeTheme} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="rounded-md" onClick={openCreate} data-testid="create-theme-header">
              <Plus className="mr-1 h-3.5 w-3.5" /> Create theme
            </Button>
            <Button size="sm" variant="outline" className="rounded-md" onClick={() => setImportOpen(true)}>
              <Upload className="mr-1 h-3.5 w-3.5" /> Import
            </Button>
            <Button size="sm" variant="ghost" className="rounded-md text-muted-foreground" disabled={management.busyId !== null} onClick={reset} data-testid="reset-theme">
              <RotateCcw className="mr-1 h-3.5 w-3.5" /> Reset to default
            </Button>
          </div>
        </div>
      </section>

      <GlassToggle
        enabled={management.settings?.glassmorphismEnabled ?? activeTheme.glassmorphismEnabled}
        busy={glassBusy}
        onChange={(enabled) =>
          management.run("glass", () => management.setGlassmorphism(enabled), enabled ? "Glassmorphism enabled" : "Glassmorphism disabled").catch(handleError)
        }
      />

      {management.error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-800/50 bg-red-900/20 px-3 py-2.5 text-sm text-red-400" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{management.error}</span>
          <button type="button" className="ml-auto" onClick={() => management.setError(null)} aria-label="Dismiss error">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {management.notice && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground" role="status" data-testid="theme-notice">
          <Check className="h-4 w-4 text-brand-500" />
          <span>{management.notice}</span>
          <button type="button" className="ml-auto text-muted-foreground" onClick={() => management.setNotice(null)} aria-label="Dismiss">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {management.loading ? (
        <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <ThemeLibrary
            themes={management.themes}
            activeThemeId={management.settings?.activeThemeId ?? null}
            busyId={management.busyId}
            onActivate={activate}
            onEdit={openEdit}
            onDuplicate={duplicate}
            onArchive={archive}
            onRestore={restore}
            onExport={exportTheme}
            onPreview={(theme) => {
              setPreview({ theme });
              setPreviewMode("dark");
            }}
            onCreate={openCreate}
          />

          {management.archivedCount > 0 && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => management.setShowArchived(!management.showArchived)}
            >
              {management.showArchived ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {management.showArchived ? "Hide" : "Show"} {management.archivedCount} archived theme{management.archivedCount === 1 ? "" : "s"}
            </button>
          )}

          {/* Full preview of the active theme */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-medium text-foreground">Platform preview</h2>
                <p className="text-xs text-muted-foreground">Isolated preview of {preview ? preview.theme.name : "the active theme"}.</p>
              </div>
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
            <ThemePreviewFrame
              colors={preview?.theme ?? activeTheme}
              glassmorphismEnabled={preview?.theme.glassmorphismEnabled ?? activeTheme.glassmorphismEnabled}
              mode={previewMode}
            />
          </section>

          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
            onClick={() => setHistoryOpen(!historyOpen)}
            aria-expanded={historyOpen}
          >
            <History className="h-4 w-4" /> {historyOpen ? "Hide" : "Show"} version history
          </button>
          {historyOpen && (
            <ThemeHistory versions={management.versions} activeVersionId={management.activeVersionId} busyId={management.busyId} onRollback={rollback} />
          )}
        </>
      )}

      <ThemeEditor
        open={editorOpen}
        theme={editing}
        busy={management.busyId !== null}
        onSave={save}
        onPublish={publishDraft}
        onClose={() => setEditorOpen(false)}
      />
      <ThemeImportDialog
        open={importOpen}
        busy={management.busyId !== null}
        onImport={async (data) => {
          const created = await management.importTheme(data);
          management.setNotice(`${created.name} imported`);
        }}
        onClose={() => setImportOpen(false)}
      />
    </div>
  );
}
