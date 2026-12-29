// ─── API Client — Platform Theme Management ───────────────────────────────
// Typed wrappers for the theme administration API and the public active-theme
// endpoint. Admin calls go through apiFetch (bearer token + 401 refresh retry).
import { apiFetch } from "./api-core";
import type {
  ActivePlatformTheme,
  ContrastReport,
  PlatformTheme,
  PlatformThemeSettings,
  PlatformThemeVersion,
  ThemeColors,
  ThemeExport,
} from "@orbin/shared";

export type { ActivePlatformTheme, PlatformTheme, PlatformThemeSettings, PlatformThemeVersion, ThemeColors, ThemeExport, ContrastReport };

export interface ThemeLibraryResponse {
  data: PlatformTheme[];
  settings: PlatformThemeSettings;
}

export interface ThemePreviewResponse {
  data: {
    colors: ThemeColors;
    glassmorphismEnabled: boolean;
    css: string;
    contrast: ContrastReport;
  };
}

export interface PublishThemeResponse {
  data: PlatformThemeVersion;
  created: boolean;
  active: ActivePlatformTheme;
  settings: PlatformThemeSettings;
}

const ADMIN = "/admin";

export function apiListThemes(): Promise<ThemeLibraryResponse> {
  return apiFetch<ThemeLibraryResponse>(`${ADMIN}/themes`);
}

export function apiCreateTheme(input: {
  name: string;
  description?: string | null;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  glassmorphismEnabled?: boolean;
}): Promise<{ data: PlatformTheme }> {
  return apiFetch(`${ADMIN}/themes`, { method: "POST", body: JSON.stringify(input) });
}

export function apiUpdateTheme(
  id: string,
  input: Partial<{
    name: string;
    description: string | null;
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    glassmorphismEnabled: boolean;
  }>,
): Promise<{ data: PlatformTheme }> {
  return apiFetch(`${ADMIN}/themes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function apiArchiveTheme(id: string): Promise<{ ok: true; data: PlatformTheme }> {
  return apiFetch(`${ADMIN}/themes/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function apiRestoreTheme(id: string): Promise<{ data: PlatformTheme }> {
  return apiFetch(`${ADMIN}/themes/${encodeURIComponent(id)}/restore`, { method: "POST" });
}

export function apiDuplicateTheme(id: string): Promise<{ data: PlatformTheme }> {
  return apiFetch(`${ADMIN}/themes/${encodeURIComponent(id)}/duplicate`, { method: "POST" });
}

export function apiPreviewTheme(
  input: Partial<ThemeColors> & { glassmorphismEnabled?: boolean },
): Promise<ThemePreviewResponse> {
  return apiFetch<ThemePreviewResponse>(`${ADMIN}/themes/preview`, { method: "POST", body: JSON.stringify(input) });
}

export function apiExportTheme(id: string): Promise<{ data: ThemeExport }> {
  return apiFetch(`${ADMIN}/themes/${encodeURIComponent(id)}/export`);
}

export function apiImportTheme(input: ThemeExport): Promise<{ data: PlatformTheme }> {
  return apiFetch(`${ADMIN}/themes/import`, { method: "POST", body: JSON.stringify(input) });
}

export function apiPublishTheme(
  id: string,
  options: { glassmorphismEnabled?: boolean; note?: string } = {},
): Promise<PublishThemeResponse> {
  return apiFetch<PublishThemeResponse>(`${ADMIN}/themes/${encodeURIComponent(id)}/publish`, {
    method: "POST",
    body: JSON.stringify(options),
  });
}

export function apiGetThemeSettings(): Promise<{ data: PlatformThemeSettings }> {
  return apiFetch(`${ADMIN}/theme-settings`);
}

export function apiUpdateThemeSettings(input: { glassmorphismEnabled: boolean }): Promise<{
  data: PlatformThemeSettings;
  active: ActivePlatformTheme;
}> {
  return apiFetch(`${ADMIN}/theme-settings`, { method: "PATCH", body: JSON.stringify(input) });
}

export function apiResetThemeSettings(): Promise<{ active: ActivePlatformTheme; version: PlatformThemeVersion }> {
  return apiFetch(`${ADMIN}/theme-settings/reset`, { method: "POST" });
}

export function apiListThemeVersions(limit = 30): Promise<{ data: PlatformThemeVersion[]; activeVersionId: string | null }> {
  return apiFetch(`${ADMIN}/theme-versions?limit=${limit}`);
}

export function apiRollbackThemeVersion(versionId: string): Promise<{ data: PlatformThemeVersion; active: ActivePlatformTheme }> {
  return apiFetch(`${ADMIN}/theme-versions/${encodeURIComponent(versionId)}/rollback`, { method: "POST" });
}
