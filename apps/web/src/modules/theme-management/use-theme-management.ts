"use client";

import { useCallback, useEffect, useState } from "react";
import {
  apiArchiveTheme,
  apiCreateTheme,
  apiDuplicateTheme,
  apiGetThemeSettings,
  apiImportTheme,
  apiListThemes,
  apiListThemeVersions,
  apiPublishTheme,
  apiResetThemeSettings,
  apiRestoreTheme,
  apiRollbackThemeVersion,
  apiUpdateThemeSettings,
  apiUpdateTheme,
  type PlatformTheme,
  type PlatformThemeSettings,
  type PlatformThemeVersion,
  type ThemeColors,
  type ThemeExport,
} from "@/lib/api-themes";
import { usePlatformTheme } from "@/providers/platform-theme-provider";
import { ApiError } from "@/lib/api-core";

export interface ThemeDraft extends ThemeColors {
  name: string;
  description: string;
  glassmorphismEnabled: boolean;
}

export type ThemeView = "library" | "editor" | "history";

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    const body = err.body as { error?: unknown; details?: unknown };
    if (typeof body.error === "string") return body.error;
    if (body.error && typeof body.error === "object") {
      const first = Object.values(body.error as Record<string, unknown>)[0];
      if (Array.isArray(first) && typeof first[0] === "string") return first[0] as string;
    }
    if (typeof body.details === "string") return body.details;
  }
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * State and actions for Platform Admin → Appearance → Theme Management.
 * Every successful publish or settings change applies the new theme locally
 * through the global provider, so the administrator sees it instantly.
 */
export function useThemeManagement() {
  const { apply } = usePlatformTheme();
  const [themes, setThemes] = useState<PlatformTheme[]>([]);
  const [settings, setSettings] = useState<PlatformThemeSettings | null>(null);
  const [versions, setVersions] = useState<PlatformThemeVersion[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [library, history] = await Promise.all([apiListThemes(), apiListThemeVersions(40)]);
      setThemes(library.data);
      setSettings(library.settings);
      setVersions(history.data);
      setActiveVersionId(history.activeVersionId);
    } catch (err) {
      setError(messageOf(err, "Failed to load themes"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = useCallback(
    async (id: string | null, action: () => Promise<unknown>, successMessage?: string) => {
      setBusyId(id);
      setError(null);
      setNotice(null);
      try {
        await action();
        if (successMessage) setNotice(successMessage);
      } catch (err) {
        setError(messageOf(err, "The operation failed"));
        throw err;
      } finally {
        setBusyId(null);
      }
    },
    [],
  );

  const refreshLibraryOnly = useCallback(async () => {
    const library = await apiListThemes();
    setThemes(library.data);
    setSettings(library.settings);
  }, []);

  const saveTheme = useCallback(
    async (id: string | null, draft: ThemeDraft): Promise<PlatformTheme> => {
      const payload = {
        name: draft.name.trim(),
        description: draft.description.trim() || null,
        primaryColor: draft.primaryColor,
        secondaryColor: draft.secondaryColor,
        accentColor: draft.accentColor,
        glassmorphismEnabled: draft.glassmorphismEnabled,
      };
      const result = id ? await apiUpdateTheme(id, payload) : await apiCreateTheme(payload);
      await refreshLibraryOnly();
      return result.data;
    },
    [refreshLibraryOnly],
  );

  const publish = useCallback(
    async (id: string, options: { glassmorphismEnabled?: boolean } = {}) => {
      const result = await apiPublishTheme(id, options);
      apply(result.active);
      setSettings(result.settings);
      setVersions((prev) => (prev.some((v) => v.id === result.data.id) ? prev : [result.data, ...prev]));
      setActiveVersionId(result.data.id);
      await refreshLibraryOnly();
      return result;
    },
    [apply, refreshLibraryOnly],
  );

  const archive = useCallback(
    async (id: string) => {
      await apiArchiveTheme(id);
      await refreshLibraryOnly();
    },
    [refreshLibraryOnly],
  );

  const restore = useCallback(
    async (id: string) => {
      await apiRestoreTheme(id);
      await refreshLibraryOnly();
    },
    [refreshLibraryOnly],
  );

  const duplicate = useCallback(
    async (id: string) => {
      const result = await apiDuplicateTheme(id);
      await refreshLibraryOnly();
      return result.data;
    },
    [refreshLibraryOnly],
  );

  const setGlassmorphism = useCallback(
    async (enabled: boolean) => {
      const result = await apiUpdateThemeSettings({ glassmorphismEnabled: enabled });
      apply(result.active);
      setSettings(result.data);
    },
    [apply],
  );

  const reset = useCallback(async () => {
    const result = await apiResetThemeSettings();
    apply(result.active);
    await load();
  }, [apply, load]);

  const importTheme = useCallback(
    async (data: ThemeExport) => {
      const result = await apiImportTheme(data);
      await refreshLibraryOnly();
      return result.data;
    },
    [refreshLibraryOnly],
  );

  const rollback = useCallback(
    async (versionId: string) => {
      const result = await apiRollbackThemeVersion(versionId);
      apply(result.active);
      setActiveVersionId(result.data.id);
      await Promise.all([refreshLibraryOnly(), apiListThemeVersions(40).then((h) => setVersions(h.data))]);
    },
    [apply, refreshLibraryOnly],
  );

  return {
    themes: showArchived ? themes : themes.filter((t) => t.enabled),
    archivedCount: themes.filter((t) => !t.enabled).length,
    showArchived,
    setShowArchived,
    settings,
    versions,
    activeVersionId,
    loading,
    busyId,
    error,
    notice,
    setError,
    setNotice,
    run,
    reload: load,
    saveTheme,
    publish,
    archive,
    restore,
    duplicate,
    setGlassmorphism,
    reset,
    importTheme,
    rollback,
  };
}

export type ThemeManagement = ReturnType<typeof useThemeManagement>;
