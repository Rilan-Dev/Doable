/**
 * Route tests for the dynamic platform theme API.
 *
 * The database is replaced by a small in-memory fake that answers the exact
 * statements issued by packages/db/src/queries/platform-themes.ts, so the real
 * query code (including the transactional publish path) runs end to end. The
 * WebSocket broadcast is captured through a stubbed global fetch.
 *
 * Run: node --experimental-test-module-mocks --import tsx --test \
 *      services/api/src/routes/__tests__/admin-themes.test.ts
 * (node:test module mocking requires the flag on Node 22/24)
 */
import { test, before, mock } from "node:test";
import assert from "node:assert/strict";

// Must be set BEFORE importing modules that read secrets at load time.
process.env.JWT_SECRET = process.env.JWT_SECRET ?? "test-secret-for-theme-routes";
process.env.INTERNAL_SECRET = process.env.INTERNAL_SECRET ?? "test-internal-secret";
process.env.NODE_ENV = process.env.NODE_ENV ?? "test";

const ADMIN_ID = "11111111-1111-1111-1111-111111111111";
const USER_ID = "22222222-2222-2222-2222-222222222222";

type Row = Record<string, unknown>;

interface FakeState {
  admins: Set<string>;
  themes: Map<string, Row>;
  versions: Map<number, Row>;
  settings: Row | null;
  seq: number;
  audit: Row[];
  broadcasts: unknown[];
}

function iso(date: Date): string {
  return date.toISOString();
}

function makeState(): FakeState {
  const now = new Date("2026-12-30T00:00:00Z");
  const themes = new Map<string, Row>();
  for (const [id, name, primary, secondary, accent, glass] of [
    ["royal-monarch", "Royal Monarch", "#1D4ED8", "#0D1122", "#D4AF37", true],
    ["cyber-terminal", "Cyber Terminal", "#06B6D4", "#0B1120", "#F59E0B", true],
  ] as const) {
    themes.set(id, {
      id, name, description: null, primary_color: primary, secondary_color: secondary, accent_color: accent,
      glassmorphism_enabled: glass, enabled: true, is_preset: true, version: 1,
      created_by: null, updated_by: null, created_at: now, updated_at: now,
    });
  }
  const version: Row = {
    id: "v1-uuid", version: 1, theme_id: "royal-monarch", name: "Royal Monarch",
    primary_color: "#1D4ED8", secondary_color: "#0D1122", accent_color: "#D4AF37",
    glassmorphism_enabled: true, note: "Initial default theme", published_by: null, published_at: now,
  };
  return {
    admins: new Set([ADMIN_ID]),
    themes,
    versions: new Map([[1, version]]),
    settings: { active_theme_id: "royal-monarch", active_version: 1, glassmorphism_enabled: true, updated_by: null, updated_at: now },
    seq: 1,
    audit: [],
    broadcasts: [],
  };
}

let state: FakeState = makeState();

const VERSION_COLS = "id, version, theme_id, name, primary_color, secondary_color, accent_color, glassmorphism_enabled, note, published_by, published_at";

/** Route tagged-template statements to the in-memory state. Throws on unknown SQL. */
function fakeSql(strings: TemplateStringsArray, ...params: unknown[]): Promise<Row[]> {
  const q = strings.join("$").replace(/\s+/g, " ").trim();
  // Column lists and fragments arrive as objects; only primitives are parameters.
  const args = params.filter((value) => value === null || typeof value !== "object");

  async function run(): Promise<Row[]> {
    // `sql`` is an empty fragment in the real driver (conditional WHERE branches).
    if (q === "") return [];

    if (q.includes("is_platform_admin FROM users")) {
      return [{ is_platform_admin: state.admins.has(String(args[0])) }];
    }

    if (q.includes("INSERT INTO admin_audit_log")) {
      // (actor_id, actor_email, 'platform_admin', action, resource_type, resource_id, …)
      state.audit.push({ action: String(args[2]), resourceType: args[3], resourceId: args[4] });
      return [];
    }

    if (q.includes("SELECT active_version FROM platform_theme_settings WHERE id = 1 FOR UPDATE")) {
      return [{}];
    }

    if (q.startsWith("SELECT active_theme_id, active_version, glassmorphism_enabled, updated_by, updated_at FROM platform_theme_settings WHERE id = 1")) {
      return state.settings ? [state.settings] : [];
    }

    if (q.startsWith("INSERT INTO platform_theme_settings")) {
      // (id = 1 literal, glassmorphism_enabled, updated_by)
      state.settings = {
        ...(state.settings ?? { active_theme_id: null, active_version: null }),
        glassmorphism_enabled: args[0],
        updated_by: args[1] ?? null,
        updated_at: new Date(),
      };
      return [state.settings];
    }

    if (q.includes("FROM platform_theme_versions v WHERE v.version = $")) {
      const version = state.versions.get(Number(args[0]));
      return version ? [version] : [];
    }

    if (q.includes("FROM platform_theme_versions") && q.includes("WHERE theme_id = $ ORDER BY version DESC LIMIT 1")) {
      return [...state.versions.values()]
        .filter((v) => v.theme_id === args[0])
        .sort((a, b) => Number(b.version) - Number(a.version))
        .slice(0, 1);
    }

    if (q.includes("FROM platform_theme_versions") && q.includes("WHERE id = $")) {
      return [...state.versions.values()].filter((v) => v.id === args[0]);
    }

    if (q.includes("FROM platform_theme_versions") && q.includes("ORDER BY version DESC LIMIT $")) {
      const limit = Number(args[args.length - 1]);
      const themeId = args.length > 1 ? args[0] : undefined;
      return [...state.versions.values()]
        .filter((v) => themeId === undefined || v.theme_id === themeId)
        .sort((a, b) => Number(b.version) - Number(a.version))
        .slice(0, limit);
    }

    if (q.startsWith("INSERT INTO platform_theme_versions")) {
      // (nextval() literal, theme_id, name, primary, secondary, accent, glass, note, published_by)
      const [themeId, name, primary, secondary, accent, glass, note, publishedBy] = args as [
        string, string, string, string, string, boolean, string | null, string | null,
      ];
      const version = ++state.seq;
      const row: Row = {
        id: `v${version}-uuid`, version, theme_id: themeId, name,
        primary_color: primary, secondary_color: secondary, accent_color: accent,
        glassmorphism_enabled: glass, note, published_by: publishedBy, published_at: new Date(),
      };
      state.versions.set(version, row);
      return [row];
    }

    if (q.startsWith("UPDATE platform_themes SET version = version + 1")) {
      const theme = state.themes.get(String(args[0]));
      if (theme) theme.version = Number(theme.version) + 1;
      return [];
    }

    if (q.startsWith("UPDATE platform_theme_settings SET active_theme_id = $")) {
      // (active_theme_id, active_version, glassmorphism_enabled, updated_by)
      const [themeId, activeVersion, glass, updatedBy] = args as [string, number, boolean, string | null];
      state.settings = {
        active_theme_id: themeId, active_version: activeVersion,
        glassmorphism_enabled: glass, updated_by: updatedBy, updated_at: new Date(),
      };
      return [];
    }

    // Nested fragment used by findThemeByName(name, excludeId).
    if (q.startsWith("AND id <> $")) return [];

    // Rollback re-enables an archived theme.
    if (q.startsWith("UPDATE platform_themes SET enabled = true, updated_at = now() WHERE id = $ AND enabled = false")) {
      const theme = state.themes.get(String(args[0]));
      if (theme) theme.enabled = true;
      return [];
    }

    if (q.startsWith("UPDATE platform_themes SET enabled = $")) {
      // (enabled, updated_by, id)
      const theme = state.themes.get(String(args[2]));
      if (!theme) return [];
      theme.enabled = args[0];
      theme.updated_at = new Date();
      return [theme];
    }

    if (q.startsWith("UPDATE platform_themes SET name = COALESCE")) {
      // (name, description-is-undefined, description, primary, secondary, accent, glass, updated_by, id)
      const theme = state.themes.get(String(args[8]));
      if (!theme) return [];
      const [name, descriptionIsUndefined, description, primary, secondary, accent, glass] = args as [
        string, boolean, string | null, string, string, string, boolean,
      ];
      if (name !== null) theme.name = name;
      if (!descriptionIsUndefined) theme.description = description;
      if (primary !== null) theme.primary_color = primary;
      if (secondary !== null) theme.secondary_color = secondary;
      if (accent !== null) theme.accent_color = accent;
      if (glass !== null) theme.glassmorphism_enabled = glass;
      theme.updated_at = new Date();
      return [theme];
    }

    if (q.includes("FROM platform_themes WHERE lower(name) = lower($)")) {
      const name = String(args[0]).toLowerCase();
      return [...state.themes.values()].filter((t) => String(t.name).toLowerCase() === name && t.enabled === true);
    }

    if (q.startsWith("SELECT $ FROM platform_themes WHERE id = $")) {
      const theme = state.themes.get(String(args[0]));
      return theme ? [theme] : [];
    }

    if (q.startsWith("SELECT $ FROM platform_themes") && q.includes("WHERE enabled = true")) {
      return [...state.themes.values()].filter((t) => t.enabled === true);
    }

    if (q.startsWith("SELECT $ FROM platform_themes")) {
      return [...state.themes.values()];
    }

    if (q.startsWith("INSERT INTO platform_themes")) {
      // (id, name, description, primary, secondary, accent, glass, is_preset, created_by) — enabled/version are literals
      const [id, name, description, primary, secondary, accent, glass, isPreset, createdBy] = args as [
        string, string, string | null, string, string, string, boolean, boolean, string | null,
      ];
      const now = new Date();
      const row: Row = {
        id, name, description, primary_color: primary, secondary_color: secondary, accent_color: accent,
        glassmorphism_enabled: glass, enabled: true, is_preset: isPreset, version: 0,
        created_by: createdBy, updated_by: createdBy, created_at: now, updated_at: now,
      };
      state.themes.set(id, row);
      return [row];
    }

    throw new Error(`fakeSql: unexpected query: ${q}`);
  }

  return run();
}

// Fragments are objects so they are filtered out of the parameter list.
(fakeSql as unknown as { unsafe: (text: string) => unknown }).unsafe = (text: string) => ({ fragment: text });
(fakeSql as unknown as { json: (value: unknown) => unknown }).json = (value: unknown) => ({ json: value });
(fakeSql as unknown as { begin: (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown> }).begin = (fn) => fn(fakeSql);

mock.module("../../db/index.js", { namedExports: { sql: fakeSql } });

// Stub the WebSocket broadcast so we can assert it fires with the new theme.
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/internal/broadcast/all")) {
    state.broadcasts.push(JSON.parse(String(init?.body ?? "{}")));
    return new Response(JSON.stringify({ ok: true, delivered: 1 }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return originalFetch(input, init);
}) as typeof fetch;

const { adminThemeRoutes, platformThemeRoutes } = await import("../admin-themes.js");
const { signAccessToken } = await import("../../lib/jwt.js");
const { invalidateActiveThemeCache } = await import("../../lib/active-theme.js");
const { Hono } = await import("hono");

const app = new Hono();
app.route("/admin", adminThemeRoutes);
app.route("/platform/theme", platformThemeRoutes);

let adminToken: string;
let userToken: string;
before(async () => {
  adminToken = await signAccessToken(ADMIN_ID, "admin@example.com");
  userToken = await signAccessToken(USER_ID, "user@example.com");
});

function auth(token: string, body?: unknown, method = "POST"): RequestInit {
  return {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  };
}

const json = async (res: Response) => (await res.json()) as Record<string, any>;

test("admin theme endpoints reject anonymous and non-admin callers", async () => {
  const anonymous = await app.request("/admin/themes");
  assert.equal(anonymous.status, 401);
  const forbidden = await app.request("/admin/themes", auth(userToken, undefined, "GET"));
  assert.equal(forbidden.status, 403);
  const publicTheme = await app.request("/platform/theme");
  assert.equal(publicTheme.status, 200, "the active theme is public");
});

test("GET /admin/themes returns the library with settings", async () => {
  const res = await app.request("/admin/themes", auth(adminToken, undefined, "GET"));
  assert.equal(res.status, 200);
  const body = await json(res);
  assert.equal(body.data.length, 2);
  assert.equal(body.settings.activeThemeId, "royal-monarch");
  assert.equal(body.data[0].primaryColor, "#1D4ED8");
});

test("invalid colors and malformed bodies are rejected with 400", async () => {
  const badColor = await app.request("/admin/themes", auth(adminToken, { name: "Broken", primaryColor: "blue", secondaryColor: "#0D1122", accentColor: "#D4AF37" }));
  assert.equal(badColor.status, 400);
  const shortHex = await app.request("/admin/themes", auth(adminToken, { name: "Broken", primaryColor: "#FFF", secondaryColor: "#0D1122", accentColor: "#D4AF37" }));
  assert.equal(shortHex.status, 400);
  const missingName = await app.request("/admin/themes", auth(adminToken, { primaryColor: "#1D4ED8", secondaryColor: "#0D1122", accentColor: "#D4AF37" }));
  assert.equal(missingName.status, 400);
  const invalidJson = await app.request("/admin/themes", { method: "POST", headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" }, body: "{not json" });
  assert.equal(invalidJson.status, 400);
});

test("create → edit → duplicate → archive → restore a custom theme", async () => {
  const created = await app.request("/admin/themes", auth(adminToken, { name: "Midnight Test", primaryColor: "#123456", secondaryColor: "#0a0a14", accentColor: "#FACC15", glassmorphismEnabled: false }));
  assert.equal(created.status, 201);
  const theme = (await json(created)).data;
  assert.equal(theme.primaryColor, "#123456");
  assert.equal(theme.isPreset, false);
  assert.equal(theme.enabled, true);

  const duplicateName = await app.request("/admin/themes", auth(adminToken, { name: "midnight test", primaryColor: "#123456", secondaryColor: "#0a0a14", accentColor: "#FACC15" }));
  assert.equal(duplicateName.status, 409);

  const updated = await app.request(`/admin/themes/${theme.id}`, auth(adminToken, { accentColor: "#FFFFFF", name: "Midnight Test 2" }, "PATCH"));
  assert.equal(updated.status, 200);
  const updatedBody = await json(updated);
  assert.equal(updatedBody.data.accentColor, "#FFFFFF");
  assert.equal(updatedBody.data.name, "Midnight Test 2");

  const copy = await app.request(`/admin/themes/${theme.id}/duplicate`, auth(adminToken));
  assert.equal(copy.status, 201);
  assert.equal((await json(copy)).data.name, "Midnight Test 2 (copy)");

  const archived = await app.request(`/admin/themes/${theme.id}`, auth(adminToken, undefined, "DELETE"));
  assert.equal(archived.status, 200);
  assert.equal((await json(archived)).data.enabled, false);

  const restored = await app.request(`/admin/themes/${theme.id}/restore`, auth(adminToken));
  assert.equal(restored.status, 200);
  assert.equal((await json(restored)).data.enabled, true);
});

test("publish creates a version snapshot, activates it, audits and broadcasts", async () => {
  state.broadcasts.length = 0;
  const before = state.versions.size;
  const res = await app.request("/admin/themes/cyber-terminal/publish", auth(adminToken, { note: "Launch" }));
  assert.equal(res.status, 200);
  const body = await json(res);
  assert.equal(body.created, true);
  assert.equal(body.active.themeId, "cyber-terminal");
  assert.equal(body.active.primaryColor, "#06B6D4");
  assert.equal(state.versions.size, before + 1);
  assert.equal(state.settings?.active_theme_id, "cyber-terminal");
  assert.equal(state.broadcasts.length, 1, "connected clients are notified");
  assert.equal((state.broadcasts[0] as { message: { type: string } }).message.type, "platform:theme-updated");
  assert.ok(state.audit.some((entry) => entry.action === "theme.publish"));

  // Publishing again without changes re-uses the snapshot instead of duplicating it.
  const again = await app.request("/admin/themes/cyber-terminal/publish", auth(adminToken));
  assert.equal((await json(again)).created, false);
  assert.equal(state.versions.size, before + 1);
});

test("the active theme cannot be archived", async () => {
  const res = await app.request("/admin/themes/cyber-terminal", auth(adminToken, undefined, "DELETE"));
  assert.equal(res.status, 409);
});

test("rollback restores an earlier snapshot and its effects state", async () => {
  const versions = await json(await app.request("/admin/theme-versions", auth(adminToken, undefined, "GET")));
  const first = versions.data.find((v: { version: number }) => v.version === 1);
  const res = await app.request(`/admin/theme-versions/${first.id}/rollback`, auth(adminToken));
  assert.equal(res.status, 200);
  const body = await json(res);
  assert.equal(body.active.themeId, "royal-monarch");
  assert.equal(state.settings?.active_version, 1);
  assert.ok(state.audit.some((entry) => entry.action === "theme.rollback"));
});

test("the global Glassmorphism switch is validated, audited and reflected publicly", async () => {
  invalidateActiveThemeCache();
  const invalid = await app.request("/admin/theme-settings", auth(adminToken, { glassmorphismEnabled: "yes" }, "PATCH"));
  assert.equal(invalid.status, 400);
  const res = await app.request("/admin/theme-settings", auth(adminToken, { glassmorphismEnabled: false }, "PATCH"));
  assert.equal(res.status, 200);
  assert.equal((await json(res)).data.glassmorphismEnabled, false);
  invalidateActiveThemeCache();
  const publicTheme = await json(await app.request("/platform/theme"));
  assert.equal(publicTheme.glassmorphismEnabled, false);
  assert.ok(state.audit.some((entry) => entry.action === "theme.settings.update"));
});

test("preview validates an unsaved configuration and reports contrast", async () => {
  const res = await app.request("/admin/themes/preview", auth(adminToken, { primaryColor: "#FF0000", secondaryColor: "#FFFFFF", accentColor: "#00FF00", glassmorphismEnabled: true }));
  assert.equal(res.status, 200);
  const body = await json(res);
  assert.equal(typeof body.data.css, "string");
  assert.ok(body.data.contrast.checks.length > 0);
  assert.equal(body.data.contrast.passes, true, "the engine corrects contrast even for extreme inputs");
  assert.equal(body.data.colors.primaryColor, "#FF0000");
});

test("import and export a portable theme configuration", async () => {
  const exported = await json(await app.request("/admin/themes/royal-monarch/export", auth(adminToken, undefined, "GET")));
  assert.equal(exported.data.schema, 1);
  assert.equal(exported.data.primaryColor, "#1D4ED8");
  const imported = await app.request("/admin/themes/import", auth(adminToken, { ...exported.data, name: "Imported Monarch" }));
  assert.equal(imported.status, 201);
  assert.equal((await json(imported)).data.name, "Imported Monarch");
  const badSchema = await app.request("/admin/themes/import", auth(adminToken, { ...exported.data, schema: 2, name: "Bad" }));
  assert.equal(badSchema.status, 400);
});

test("the public theme endpoint supports conditional requests", async () => {
  invalidateActiveThemeCache();
  const first = await app.request("/platform/theme");
  const etag = first.headers.get("etag");
  assert.ok(etag, "ETag present");
  assert.match(first.headers.get("cache-control") ?? "", /max-age=15/);
  const revalidated = await app.request("/platform/theme", { headers: { "If-None-Match": etag! } });
  assert.equal(revalidated.status, 304);
});

test("reset restores the default appearance", async () => {
  const res = await app.request("/admin/theme-settings/reset", auth(adminToken));
  assert.equal(res.status, 200);
  assert.equal(state.settings?.active_theme_id, "royal-monarch");
  assert.equal(state.settings?.glassmorphism_enabled, true);
  assert.ok(state.audit.some((entry) => entry.action === "theme.settings.reset"));
});
