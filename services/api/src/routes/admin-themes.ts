/**
 * Platform admin — Theme Management API.
 *
 * Every route requires an authenticated platform administrator. Visual input
 * is limited to three hex colors plus the Glassmorphism flag; all management
 * operations write an `admin_audit_log` entry, and publishes are transactional
 * and versioned (see packages/db/src/queries/platform-themes.ts).
 *
 * Run tests: pnpm exec tsx --test services/api/src/routes/__tests__/admin-themes.test.ts
 */
import { Hono } from "hono";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { sql } from "../db/index.js";
import { platformThemeQueries, ThemeError, type PlatformThemeRow, type PlatformThemeVersionRow } from "@orbin/db";
import {
  DEFAULT_THEME_ID,
  previewTheme,
  validateThemeColors,
  type ActivePlatformTheme,
  type PlatformTheme,
  type PlatformThemeSettings,
  type PlatformThemeVersion,
  type ThemeExport,
  type ThemePreview,
} from "@orbin/shared";
import { authMiddleware, type AuthEnv } from "../middleware/auth.js";
import { platformAdminMiddleware } from "../middleware/platform-admin.js";
import { recordAdminAction } from "../admin/audit-log.js";
import {
  activeThemeEtag,
  getActiveTheme,
  invalidateActiveThemeCache,
  toActiveTheme,
} from "../lib/active-theme.js";
import { broadcastPlatformTheme } from "../lib/platform-theme-broadcast.js";

const themes = platformThemeQueries(sql);

const HEX = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Expected a 6-digit hex color like #1D4ED8");

const colorsSchema = z.object({
  primaryColor: HEX,
  secondaryColor: HEX,
  accentColor: HEX,
});

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(280).nullish(),
    glassmorphismEnabled: z.boolean().optional(),
  })
  .merge(colorsSchema);

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    description: z.string().trim().max(280).nullable().optional(),
    glassmorphismEnabled: z.boolean().optional(),
    primaryColor: HEX.optional(),
    secondaryColor: HEX.optional(),
    accentColor: HEX.optional(),
  })
  .strict();

const previewSchema = z
  .object({ glassmorphismEnabled: z.boolean().optional() })
  .merge(colorsSchema.partial())
  .strict();

const publishSchema = z
  .object({
    glassmorphismEnabled: z.boolean().optional(),
    note: z.string().trim().max(120).optional(),
  })
  .strict();

const settingsSchema = z.object({ glassmorphismEnabled: z.boolean() }).strict();

const importSchema = z
  .object({
    schema: z.literal(1),
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(280).nullish(),
    glassmorphismEnabled: z.boolean().optional(),
  })
  .merge(colorsSchema)
  .strict();

// ─── Mappers ──────────────────────────────────────────────────

function toTheme(row: PlatformThemeRow): PlatformTheme {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
    accentColor: row.accent_color,
    glassmorphismEnabled: row.glassmorphism_enabled,
    enabled: row.enabled,
    isPreset: row.is_preset,
    version: row.version,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function toVersion(row: PlatformThemeVersionRow): PlatformThemeVersion {
  return {
    id: row.id,
    version: row.version,
    themeId: row.theme_id,
    name: row.name,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
    accentColor: row.accent_color,
    glassmorphismEnabled: row.glassmorphism_enabled,
    note: row.note,
    publishedBy: row.published_by,
    publishedAt: new Date(row.published_at).toISOString(),
  };
}

async function toSettings(): Promise<PlatformThemeSettings> {
  const [row, active] = await Promise.all([themes.getSettings(), themes.getActive()]);
  return {
    activeThemeId: row.active_theme_id,
    activeVersionId: active?.id ?? null,
    glassmorphismEnabled: row.glassmorphism_enabled,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

/** Refresh caches, notify connected clients and return the new active theme. */
async function afterChange(): Promise<ActivePlatformTheme> {
  invalidateActiveThemeCache();
  const active = await getActiveTheme();
  void broadcastPlatformTheme(active);
  return active;
}

function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown):
  | { ok: true; data: z.infer<T> }
  | { ok: false; error: z.ZodError } {
  const parsed = schema.safeParse(body);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: parsed.error };
}

// ─── Router ───────────────────────────────────────────────────

export const adminThemeRoutes = new Hono<AuthEnv>({ strict: false });

adminThemeRoutes.use("*", authMiddleware);
adminThemeRoutes.use("*", platformAdminMiddleware);

adminThemeRoutes.onError((err, c) => {
  if (err instanceof ThemeError) return c.json({ error: err.message }, err.status as 400);
  throw err;
});

// GET /admin/themes — library + settings
adminThemeRoutes.get("/themes", async (c) => {
  const [rows, settings] = await Promise.all([themes.listThemes(true), toSettings()]);
  return c.json({ data: rows.map(toTheme), settings });
});

// POST /admin/themes/preview — validate an unsaved configuration
adminThemeRoutes.post("/themes/preview", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = parseBody(previewSchema, body);
  if (!parsed.ok) return c.json({ error: parsed.error.flatten() }, 400);
  const colors = validateThemeColors(parsed.data);
  if (!colors.valid) return c.json({ error: "Invalid theme colors", details: colors.errors }, 400);
  const preview: ThemePreview = previewTheme({
    ...colors.colors,
    glassmorphismEnabled: parsed.data.glassmorphismEnabled ?? true,
  });
  return c.json({ data: preview });
});

// POST /admin/themes/import
adminThemeRoutes.post("/themes/import", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = parseBody(importSchema, body);
  if (!parsed.ok) return c.json({ error: parsed.error.flatten() }, 400);
  const colors = validateThemeColors(parsed.data);
  if (!colors.valid) return c.json({ error: "Invalid theme colors", details: colors.errors }, 400);
  const adminId = c.get("userId");
  const name = parsed.data.name.trim();
  if (await themes.findThemeByName(name)) {
    return c.json({ error: "A theme with this name already exists" }, 409);
  }
  const row = await themes.createTheme({
    id: randomUUID(),
    name,
    description: parsed.data.description?.trim() || null,
    primaryColor: colors.colors.primaryColor,
    secondaryColor: colors.colors.secondaryColor,
    accentColor: colors.colors.accentColor,
    glassmorphismEnabled: parsed.data.glassmorphismEnabled ?? true,
    isPreset: false,
    createdBy: adminId,
  });
  await recordAdminAction(c, {
    action: "theme.import",
    resourceType: "platform_theme",
    resourceId: row.id,
    details: { name: row.name, ...colors.colors },
  });
  return c.json({ data: toTheme(row) }, 201);
});

// POST /admin/themes — create
adminThemeRoutes.post("/themes", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = parseBody(createSchema, body);
  if (!parsed.ok) return c.json({ error: parsed.error.flatten() }, 400);
  const colors = validateThemeColors(parsed.data);
  if (!colors.valid) return c.json({ error: "Invalid theme colors", details: colors.errors }, 400);
  const adminId = c.get("userId");
  const name = parsed.data.name.trim();
  if (await themes.findThemeByName(name)) {
    return c.json({ error: "A theme with this name already exists" }, 409);
  }
  const row = await themes.createTheme({
    id: randomUUID(),
    name,
    description: parsed.data.description?.trim() || null,
    primaryColor: colors.colors.primaryColor,
    secondaryColor: colors.colors.secondaryColor,
    accentColor: colors.colors.accentColor,
    glassmorphismEnabled: parsed.data.glassmorphismEnabled ?? true,
    isPreset: false,
    createdBy: adminId,
  });
  await recordAdminAction(c, {
    action: "theme.create",
    resourceType: "platform_theme",
    resourceId: row.id,
    details: { name: row.name, ...colors.colors },
  });
  return c.json({ data: toTheme(row) }, 201);
});

// GET /admin/theme-settings
adminThemeRoutes.get("/theme-settings", async (c) => c.json({ data: await toSettings() }));

// PATCH /admin/theme-settings — global Glassmorphism switch
adminThemeRoutes.patch("/theme-settings", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = parseBody(settingsSchema, body);
  if (!parsed.ok) return c.json({ error: parsed.error.flatten() }, 400);
  await themes.setGlassmorphism(parsed.data.glassmorphismEnabled, c.get("userId"));
  await recordAdminAction(c, {
    action: "theme.settings.update",
    resourceType: "platform_theme_settings",
    resourceId: "global",
    details: { glassmorphismEnabled: parsed.data.glassmorphismEnabled },
  });
  const active = await afterChange();
  return c.json({ data: await toSettings(), active });
});

// POST /admin/theme-settings/reset — restore the default platform appearance
adminThemeRoutes.post("/theme-settings/reset", async (c) => {
  const adminId = c.get("userId");
  const defaultTheme = await themes.getTheme(DEFAULT_THEME_ID);
  if (!defaultTheme) return c.json({ error: "Default theme is not installed" }, 500);
  if (!defaultTheme.enabled) await themes.setThemeEnabled(defaultTheme.id, true, adminId);
  const result = await themes.publish({ themeId: defaultTheme.id, publishedBy: adminId, glassmorphismEnabled: defaultTheme.glassmorphism_enabled, note: "Reset to default appearance" });
  await recordAdminAction(c, {
    action: "theme.settings.reset",
    resourceType: "platform_theme",
    resourceId: defaultTheme.id,
    details: { version: result.version.version },
  });
  const active = await afterChange();
  return c.json({ active, version: toVersion(result.version) });
});

// GET /admin/theme-versions — publish history
adminThemeRoutes.get("/theme-versions", async (c) => {
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? 30) || 30));
  const themeId = c.req.query("themeId") ?? undefined;
  const rows = await themes.listVersions(limit, themeId);
  const settings = await toSettings();
  return c.json({ data: rows.map(toVersion), activeVersion: settings.activeVersionId });
});

// POST /admin/theme-versions/:id/rollback — restore a published snapshot
adminThemeRoutes.post("/theme-versions/:id/rollback", async (c) => {
  const adminId = c.get("userId");
  const result = await themes.activateVersion(c.req.param("id"), adminId);
  await recordAdminAction(c, {
    action: "theme.rollback",
    resourceType: "platform_theme_version",
    resourceId: result.version.id,
    details: {
      themeId: result.version.theme_id,
      version: result.version.version,
      previousVersion: result.previousVersion,
      name: result.version.name,
    },
  });
  const active = await afterChange();
  return c.json({ data: toVersion(result.version), active });
});

// GET /admin/themes/:id/export
adminThemeRoutes.get("/themes/:id/export", async (c) => {
  const row = await themes.getTheme(c.req.param("id"));
  if (!row) return c.json({ error: "Theme not found" }, 404);
  const exported: ThemeExport = {
    schema: 1,
    name: row.name,
    description: row.description,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
    accentColor: row.accent_color,
    glassmorphismEnabled: row.glassmorphism_enabled,
  };
  await recordAdminAction(c, { action: "theme.export", resourceType: "platform_theme", resourceId: row.id });
  return c.json({ data: exported });
});

// GET /admin/themes/:id
adminThemeRoutes.get("/themes/:id", async (c) => {
  const row = await themes.getTheme(c.req.param("id"));
  if (!row) return c.json({ error: "Theme not found" }, 404);
  return c.json({ data: toTheme(row) });
});

// PATCH /admin/themes/:id — update draft
adminThemeRoutes.patch("/themes/:id", async (c) => {
  const id = c.req.param("id");
  const row = await themes.getTheme(id);
  if (!row) return c.json({ error: "Theme not found" }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = parseBody(updateSchema, body);
  if (!parsed.ok) return c.json({ error: parsed.error.flatten() }, 400);

  const patch = parsed.data;
  const nextName = patch.name?.trim();
  if (nextName && nextName.toLowerCase() !== row.name.toLowerCase()) {
    if (await themes.findThemeByName(nextName, id)) {
      return c.json({ error: "A theme with this name already exists" }, 409);
    }
  }
  const merged = validateThemeColors({
    primaryColor: patch.primaryColor ?? row.primary_color,
    secondaryColor: patch.secondaryColor ?? row.secondary_color,
    accentColor: patch.accentColor ?? row.accent_color,
  });
  if (!merged.valid) return c.json({ error: "Invalid theme colors", details: merged.errors }, 400);

  const updated = await themes.updateTheme(
    id,
    {
      name: nextName,
      description: patch.description,
      primaryColor: merged.colors.primaryColor,
      secondaryColor: merged.colors.secondaryColor,
      accentColor: merged.colors.accentColor,
      glassmorphismEnabled: patch.glassmorphismEnabled,
    },
    c.get("userId"),
  );
  if (!updated) return c.json({ error: "Theme not found" }, 404);
  await recordAdminAction(c, {
    action: "theme.update",
    resourceType: "platform_theme",
    resourceId: id,
    details: {
      name: updated.name,
      primaryColor: updated.primary_color,
      secondaryColor: updated.secondary_color,
      accentColor: updated.accent_color,
    },
  });
  return c.json({ data: toTheme(updated) });
});

// DELETE /admin/themes/:id — archive (the active theme cannot be archived)
adminThemeRoutes.delete("/themes/:id", async (c) => {
  const id = c.req.param("id");
  const settings = await themes.getSettings();
  if (settings.active_theme_id === id) {
    return c.json({ error: "The active theme cannot be archived. Activate another theme first." }, 409);
  }
  const row = await themes.setThemeEnabled(id, false, c.get("userId"));
  if (!row) return c.json({ error: "Theme not found" }, 404);
  await recordAdminAction(c, { action: "theme.archive", resourceType: "platform_theme", resourceId: id, details: { name: row.name } });
  return c.json({ ok: true, data: toTheme(row) });
});

// POST /admin/themes/:id/restore — un-archive
adminThemeRoutes.post("/themes/:id/restore", async (c) => {
  const row = await themes.setThemeEnabled(c.req.param("id"), true, c.get("userId"));
  if (!row) return c.json({ error: "Theme not found" }, 404);
  await recordAdminAction(c, { action: "theme.restore", resourceType: "platform_theme", resourceId: row.id, details: { name: row.name } });
  return c.json({ data: toTheme(row) });
});

// POST /admin/themes/:id/duplicate
adminThemeRoutes.post("/themes/:id/duplicate", async (c) => {
  const source = await themes.getTheme(c.req.param("id"));
  if (!source) return c.json({ error: "Theme not found" }, 404);
  const adminId = c.get("userId");
  let name = `${source.name} (copy)`.slice(0, 60);
  for (let i = 2; i < 100 && (await themes.findThemeByName(name)); i++) {
    name = `${source.name} (copy ${i})`.slice(0, 60);
  }
  const row = await themes.createTheme({
    id: randomUUID(),
    name,
    description: source.description,
    primaryColor: source.primary_color,
    secondaryColor: source.secondary_color,
    accentColor: source.accent_color,
    glassmorphismEnabled: source.glassmorphism_enabled,
    isPreset: false,
    createdBy: adminId,
  });
  await recordAdminAction(c, {
    action: "theme.duplicate",
    resourceType: "platform_theme",
    resourceId: row.id,
    details: { name: row.name, sourceId: source.id },
  });
  return c.json({ data: toTheme(row) }, 201);
});

// POST /admin/themes/:id/preview — validate the saved configuration
adminThemeRoutes.post("/themes/:id/preview", async (c) => {
  const row = await themes.getTheme(c.req.param("id"));
  if (!row) return c.json({ error: "Theme not found" }, 404);
  const body = await c.req.json().catch(() => ({}));
  const parsed = parseBody(previewSchema, body ?? {});
  if (!parsed.ok) return c.json({ error: parsed.error.flatten() }, 400);
  const colors = validateThemeColors({
    primaryColor: parsed.data.primaryColor ?? row.primary_color,
    secondaryColor: parsed.data.secondaryColor ?? row.secondary_color,
    accentColor: parsed.data.accentColor ?? row.accent_color,
  });
  if (!colors.valid) return c.json({ error: "Invalid theme colors", details: colors.errors }, 400);
  const preview: ThemePreview = previewTheme({
    ...colors.colors,
    glassmorphismEnabled: parsed.data.glassmorphismEnabled ?? row.glassmorphism_enabled,
  });
  return c.json({ data: preview });
});

// POST /admin/themes/:id/publish — publish globally
adminThemeRoutes.post("/themes/:id/publish", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => ({}));
  const parsed = parseBody(publishSchema, body ?? {});
  if (!parsed.ok) return c.json({ error: parsed.error.flatten() }, 400);

  const adminId = c.get("userId");
  const result = await themes.publish({
    themeId: id,
    publishedBy: adminId,
    glassmorphismEnabled: parsed.data.glassmorphismEnabled,
    note: parsed.data.note,
  });
  await recordAdminAction(c, {
    action: "theme.publish",
    resourceType: "platform_theme_version",
    resourceId: result.version.id,
    details: {
      themeId: id,
      name: result.version.name,
      version: result.version.version,
      previousVersion: result.previousVersion,
      created: result.created,
    },
  });
  const active = await afterChange();
  return c.json({
    data: toVersion(result.version),
    created: result.created,
    active,
    settings: await toSettings(),
  });
});

// ─── Public active theme ──────────────────────────────────────

export const platformThemeRoutes = new Hono({ strict: false });

/**
 * GET /platform/theme — the active published configuration. Public by design:
 * it is the only theme endpoint available to standard users and anonymous
 * visitors, and exposes nothing but the visual configuration.
 */
platformThemeRoutes.get("/", async (c) => {
  // Server-side renderers ask for a fresh read (`Cache-Control: no-cache`);
  // browsers and CDNs rely on the ETag below instead.
  const bypassCache = (c.req.header("Cache-Control") ?? "").includes("no-cache");
  const theme = await getActiveTheme({ bypassCache });
  const etag = activeThemeEtag(theme);
  if (c.req.header("If-None-Match") === etag) {
    return c.body(null, 304, { ETag: etag, "Cache-Control": "public, max-age=15, stale-while-revalidate=60" });
  }
  c.header("ETag", etag);
  c.header("Cache-Control", "public, max-age=15, stale-while-revalidate=60");
  return c.json(theme);
});

