import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { cors } from "hono/cors";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import type postgres from "postgres";
import { sql } from "../db/index.js";
import { authMiddleware, optionalAuthMiddleware, type AuthEnv } from "../middleware/auth.js";
import { componentCommunityRoutes } from "./component-community.js";
import { bundleComponent, componentDocument, type LibraryLanguage } from "../library/component-bundle.js";

export const componentLibraryRoutes = new Hono<AuthEnv>({ strict: false });

export class LibraryError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409) { super(message); }
}
componentLibraryRoutes.onError((error, c) => {
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
  if (error instanceof LibraryError) return c.json({ error: error.message }, error.status);
  console.error("[component-library]", error);
  return c.json({ error: "Component library request failed" }, 500);
});

const uuid = z.string().uuid();
const componentInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(4000).default(""),
  type: z.string().trim().min(1).max(40).default("custom"),
  language: z.enum(["tsx", "jsx", "ts", "js", "html", "css"]).default("tsx"),
  source: z.string().max(1_000_000).default(""),
  schema: z.record(z.unknown()).default({}),
  props: z.record(z.unknown()).default({}),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  category: z.string().trim().max(80).default(""),
  isPublic: z.boolean().default(false),
  projectId: uuid.nullable().optional(),
  forkedFromId: uuid.nullable().optional(),
  deps: z.array(uuid).max(100).default([]),
});
type ComponentInput = z.infer<typeof componentInput>;
type Query = postgres.Sql;
type ComponentRow = {
  id: string; owner_id: string; project_id: string | null; forked_from_id: string | null;
  name: string; description: string; type: string; language: ComponentInput["language"];
  source: string; schema_json: Record<string, unknown>; props_json: Record<string, unknown>;
  tags: string[]; category: string; is_public: boolean; featured: boolean; version: number; created_at: Date; updated_at: Date;
};

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new LibraryError(
    "Invalid request fields: " + parsed.error.issues.map(issue => issue.path.join(".") || "body").join(", "), 400,
  );
  return parsed.data;
}
function id(value: string | undefined): string {
  if (!value || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ||
      value === "00000000-0000-0000-0000-000000000000") throw new LibraryError("Not found", 404);
  return value;
}
function asComponent(row: ComponentRow, deps: string[]) {
  return {
    id: row.id, ownerId: row.owner_id, projectId: row.project_id, forkedFromId: row.forked_from_id,
    name: row.name, description: row.description, type: row.type, language: row.language,
    source: row.source, schema: row.schema_json, props: row.props_json, tags: row.tags, category: row.category,
    isPublic: row.is_public, version: row.version, deps, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}
async function dependencies(q: Query, componentId: string): Promise<string[]> {
  const rows = await q<{ dependency_id: string }[]>`SELECT dependency_id FROM library_component_dependencies
    WHERE component_id = ${componentId} ORDER BY dependency_id`;
  return rows.map(r => r.dependency_id);
}
async function visibleDependencies(q: Query, componentId: string, userId: string): Promise<string[]> {
  const rows = await q<{ dependency_id: string }[]>`SELECT d.dependency_id
    FROM library_component_dependencies d JOIN library_components c ON c.id = d.dependency_id
    WHERE d.component_id = ${componentId} AND (c.owner_id = ${userId} OR c.is_public)
    ORDER BY d.dependency_id`;
  return rows.map(r => r.dependency_id);
}
async function readable(q: Query, componentId: string, userId: string | null): Promise<ComponentRow> {
  const [row] = await q<ComponentRow[]>`SELECT * FROM library_components
    WHERE id = ${componentId} AND (owner_id = ${userId}::uuid OR is_public)`;
  if (!row) throw new LibraryError("Component not found", 404);
  return row;
}
async function validateDeps(q: Query, deps: string[], userId: string, isPublic: boolean, self?: string) {
  if (new Set(deps).size !== deps.length || (self && deps.includes(self))) throw new LibraryError("Invalid dependencies", 400);
  for (const dep of deps) {
    const component = await readable(q, dep, userId);
    if (isPublic && !component.is_public) throw new LibraryError("Public components require public dependencies", 400);
  }
}
async function saveVersion(q: Query, row: ComponentRow, deps: string[]) {
  await q`INSERT INTO library_component_versions(component_id, version, snapshot)
    VALUES (${row.id}, ${row.version}, ${JSON.stringify(asComponent(row, deps))}::text::jsonb)`;
}
async function transact<T>(fn: (q: Query) => Promise<T>): Promise<T> {
  return sql.begin(tx => fn(tx as unknown as Query)) as Promise<T>;
}
async function replaceDeps(q: Query, componentId: string, deps: string[]) {
  await q`DELETE FROM library_component_dependencies WHERE component_id = ${componentId}`;
  for (const dep of deps) await q`INSERT INTO library_component_dependencies(component_id, dependency_id)
    VALUES (${componentId}, ${dep})`;
}
async function compile(source: string, language: LibraryLanguage) {
  try { return await bundleComponent(source, language); }
  catch (error: any) {
    const detail = error?.errors?.[0];
    throw new LibraryError(detail ? `Component compilation failed${detail.location ? ` at line ${detail.location.line}` : ""}: ${detail.text}` : "Component compilation failed", 400);
  }
}
export async function updateComponent(componentId: string, userId: string, input: Partial<ComponentInput>, moderation?: { featured?: boolean }) {
  return transact(async q => {
    const [row] = await q<ComponentRow[]>`SELECT * FROM library_components
      WHERE id = ${componentId} AND owner_id = ${userId} FOR UPDATE`;
    if (!row) throw new LibraryError("Component not found", 404);
    const deps = input.deps ?? await dependencies(q, componentId);
    const isPublic = input.isPublic ?? row.is_public;
    if (!isPublic && row.is_public) {
      const [dependent] = await q`SELECT 1 FROM library_component_dependencies d
        JOIN library_components c ON c.id = d.component_id
        WHERE d.dependency_id = ${componentId} AND c.is_public LIMIT 1`;
      if (dependent) throw new LibraryError("Public components depend on this component", 409);
    }
    if (moderation?.featured && !isPublic) throw new LibraryError("Only public components can be featured", 400);
    await validateDeps(q, deps, userId, isPublic, componentId);
    let bundle: string | null = null;
    let updateEmbeds = false;
    if (input.source !== undefined || input.language !== undefined) {
      const [existing] = await q`SELECT EXISTS(SELECT 1 FROM library_embeds WHERE component_id = ${componentId}) AS present`;
      updateEmbeds = Boolean(existing?.present);
      if (updateEmbeds) bundle = await compile(input.source ?? row.source, input.language ?? row.language);
    }
    const [updated] = await q<ComponentRow[]>`UPDATE library_components SET
      name = ${input.name ?? row.name}, description = ${input.description ?? row.description},
      type = ${input.type ?? row.type}, language = ${input.language ?? row.language},
      source = ${input.source ?? row.source}, schema_json = ${JSON.stringify(input.schema ?? row.schema_json)}::text::jsonb,
      props_json = ${JSON.stringify(input.props ?? row.props_json)}::text::jsonb,
      tags = ${input.tags ?? row.tags}, category = ${input.category ?? row.category},
      is_public = ${isPublic}, featured = CASE WHEN NOT ${isPublic} THEN false ELSE COALESCE(${moderation?.featured ?? null}::boolean, featured) END,
      version = version + 1, updated_at = now()
      WHERE id = ${componentId} RETURNING *`;
    await replaceDeps(q, componentId, deps);
    if (updateEmbeds) await q`UPDATE library_embeds SET bundle_js = ${bundle}, bundle_version = ${updated!.version}
      WHERE component_id = ${componentId}`;
    await saveVersion(q, updated!, deps);
    return asComponent(updated!, deps);
  });
}

componentLibraryRoutes.route("/", componentCommunityRoutes);

componentLibraryRoutes.use("/components/:id/render", cors({
  origin: "*", allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["Authorization", "Content-Type"],
}));
async function renderable(userId: string, componentId: string) {
  const user = uuid.safeParse(userId).success ? userId : null;
  return readable(sql, id(componentId), user);
}
componentLibraryRoutes.get("/components/:id/render", optionalAuthMiddleware, async c => {
  const row = await renderable(c.get("userId"), c.req.param("id"));
  if (c.req.header("Accept")?.includes("application/json")) {
    return c.json({ schema: row.schema_json, source: row.source, language: row.language });
  }
  const bundle = await compile(row.source, row.language);
  return secureHtml(componentDocument(row.source, row.language, bundle, row.props_json));
});
componentLibraryRoutes.post("/components/:id/render", optionalAuthMiddleware, async c => {
  const row = await renderable(c.get("userId"), c.req.param("id"));
  return c.json({ schema: row.schema_json, source: row.source, language: row.language });
});

componentLibraryRoutes.get("/gallery", async c => {
  const limit = Math.min(100, Math.max(1, Math.floor(Number(c.req.query("limit")) || 20)));
  const search = (c.req.query("q") ?? "").slice(0, 100);
  const type = (c.req.query("type") ?? "").slice(0, 40), category = (c.req.query("category") ?? "").slice(0, 80);
  const tag = (c.req.query("tag") ?? "").slice(0, 40);
  const sort = ["recent", "name", "versions", "featured", "popular", "rated"].includes(c.req.query("sort") ?? "") ? c.req.query("sort")! : "recent";
  const rows = await sql`SELECT c.id, c.owner_id, c.name, c.description, c.type, c.language, c.tags, c.category, c.version,
    c.featured, c.view_count::text AS view_count, c.updated_at, u.display_name AS owner_name,
    COALESCE(r.average, 0)::float AS average_rating, COALESCE(r.count, 0)::int AS rating_count,
    (SELECT count(*)::int FROM library_comments m WHERE m.component_id = c.id) AS comment_count,
    (SELECT count(*)::int FROM library_components f WHERE f.forked_from_id = c.id AND f.is_public) AS fork_count
    FROM library_components c JOIN users u ON u.id = c.owner_id
    LEFT JOIN LATERAL (SELECT avg(rating) AS average, count(*) AS count FROM library_ratings WHERE component_id = c.id) r ON true
    WHERE c.is_public AND (${type} = '' OR c.type = ${type}) AND (${category} = '' OR c.category = ${category})
    AND (${tag} = '' OR ${tag} = ANY(c.tags)) AND (c.name ILIKE ${"%" + search + "%"}
      OR c.description ILIKE ${"%" + search + "%"} OR EXISTS (SELECT 1 FROM unnest(c.tags) t WHERE t ILIKE ${"%" + search + "%"}))
    ORDER BY CASE WHEN ${sort} = 'featured' THEN c.featured::int END DESC NULLS LAST,
      CASE WHEN ${sort} = 'popular' THEN c.view_count END DESC NULLS LAST,
      CASE WHEN ${sort} = 'rated' THEN r.average END DESC NULLS LAST,
      CASE WHEN ${sort} = 'versions' THEN c.version END DESC NULLS LAST,
      CASE WHEN ${sort} = 'name' THEN lower(c.name) END ASC NULLS LAST, c.updated_at DESC, c.id LIMIT ${limit}`;
  return c.json({ data: rows });
});
componentLibraryRoutes.get("/gallery/facets", async c => {
  const types = await sql`SELECT DISTINCT type FROM library_components WHERE is_public ORDER BY type`;
  const categories = await sql`SELECT DISTINCT category FROM library_components WHERE is_public AND category <> '' ORDER BY category`;
  const tags = await sql`SELECT DISTINCT unnest(tags) AS tag FROM library_components WHERE is_public ORDER BY tag`;
  return c.json({ data: { types, categories, tags } });
});
componentLibraryRoutes.get("/collections/public", async c => {
  const search = (c.req.query("q") ?? "").slice(0, 100), sort = c.req.query("sort") ?? "recent";
  const rows = await sql`SELECT c.*, u.display_name AS owner_name,
    (SELECT count(*)::int FROM library_collection_items i JOIN library_components p ON p.id = i.component_id
      WHERE i.collection_id = c.id AND p.is_public) AS item_count
    FROM library_collections c JOIN users u ON u.id = c.owner_id WHERE c.is_public
    AND (c.name ILIKE ${"%" + search + "%"} OR c.description ILIKE ${"%" + search + "%"})
    ORDER BY CASE WHEN ${sort} = 'name' THEN lower(c.name) END ASC NULLS LAST,
      CASE WHEN ${sort} = 'items' THEN (SELECT count(*) FROM library_collection_items i JOIN library_components p ON p.id = i.component_id
        WHERE i.collection_id = c.id AND p.is_public) END DESC NULLS LAST, c.updated_at DESC, c.id LIMIT 100`;
  return c.json({ data: rows });
});
componentLibraryRoutes.get("/collections/public/:id", async c => {
  const collectionId = id(c.req.param("id"));
  const [row] = await sql`SELECT id, owner_id, name, description, is_public, created_at, updated_at
    FROM library_collections WHERE id = ${collectionId} AND is_public`;
  if (!row) throw new LibraryError("Collection not found", 404);
  const items = await sql`SELECT p.id, p.name, p.description, p.type, p.language FROM library_collection_items i
    JOIN library_components p ON p.id = i.component_id WHERE i.collection_id = ${collectionId} AND p.is_public
    ORDER BY i.created_at, p.id`;
  return c.json({ data: { ...row, items } });
});

const authed = new Hono<AuthEnv>({ strict: false });
for (const route of ["/components", "/components/*", "/collections", "/collections/*", "/embeds", "/embeds/*", "/graph"]) {
  authed.use(route, authMiddleware);
}

authed.get("/components", async c => {
  const user = c.get("userId");
  const includePublic = c.req.query("public") === "true";
  const rows = await sql<ComponentRow[]>`SELECT * FROM library_components
    WHERE owner_id = ${user} OR (${includePublic} AND is_public) ORDER BY updated_at DESC LIMIT 200`;
  return c.json({ data: await Promise.all(rows.map(async r => asComponent(r, await visibleDependencies(sql, r.id, user)))) });
});
authed.post("/components", async c => {
  const user = c.get("userId");
  const input = parse(componentInput, await c.req.json().catch(() => null));
  if (input.projectId) {
    const [access] = await sql`SELECT p.id FROM projects p
      JOIN users u ON u.id = ${user}
      LEFT JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = u.id
      LEFT JOIN project_collaborators pc ON pc.project_id = p.id AND pc.user_id = u.id
      WHERE p.id = ${input.projectId} AND
      (u.is_platform_admin OR wm.role IN ('member','admin','owner') OR pc.role IN ('editor','admin','owner'))`;
    if (!access) throw new LibraryError("Project not found", 404);
  }
  const result = await transact(async q => {
    if (input.forkedFromId) await readable(q, input.forkedFromId, user);
    await validateDeps(q, input.deps, user, input.isPublic);
    const [row] = await q<ComponentRow[]>`INSERT INTO library_components
      (owner_id, project_id, forked_from_id, name, description, type, language, source, schema_json, props_json, tags, is_public, category)
      VALUES (${user}, ${input.projectId ?? null}, ${input.forkedFromId ?? null}, ${input.name}, ${input.description},
      ${input.type}, ${input.language}, ${input.source}, ${JSON.stringify(input.schema)}::text::jsonb,
      ${JSON.stringify(input.props)}::text::jsonb, ${input.tags}, ${input.isPublic}, ${input.category}) RETURNING *`;
    await replaceDeps(q, row!.id, input.deps);
    await saveVersion(q, row!, input.deps);
    return asComponent(row!, input.deps);
  });
  return c.json({ data: result }, 201);
});
authed.get("/components/:id", async c => {
  const componentId = id(c.req.param("id"));
  const row = await readable(sql, componentId, c.get("userId"));
  return c.json({ data: asComponent(row, await visibleDependencies(sql, componentId, c.get("userId"))) });
});
authed.patch("/components/:id", async c => {
  const input = parse(componentInput.partial().omit({ projectId: true, forkedFromId: true }), await c.req.json().catch(() => null));
  return c.json({ data: await updateComponent(id(c.req.param("id")), c.get("userId"), input) });
});
authed.delete("/components/:id", async c => {
  const rows = await sql`DELETE FROM library_components WHERE id = ${id(c.req.param("id"))}
    AND owner_id = ${c.get("userId")} RETURNING id`;
  if (!rows.length) throw new LibraryError("Component not found", 404);
  return c.json({ data: { id: rows[0]!.id } });
});
authed.get("/components/:id/versions", async c => {
  const componentId = id(c.req.param("id"));
  const row = await readable(sql, componentId, c.get("userId"));
  const versions = await sql`SELECT version, created_at FROM library_component_versions
    WHERE component_id = ${componentId} AND (${row.owner_id === c.get("userId")} OR snapshot->>'isPublic' = 'true')
    ORDER BY version DESC`;
  return c.json({ data: versions });
});
authed.get("/components/:id/export", async c => {
  const row = await readable(sql, id(c.req.param("id")), c.get("userId"));
  const filename = row.name.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 80) || "component";
  if (c.req.query("format") === "source") return new Response(row.source, { headers: {
    "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}.${row.language}"`,
    "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
  } });
  const data = asComponent(row, await visibleDependencies(sql, row.id, c.get("userId")));
  return new Response(JSON.stringify(data, null, 2), { headers: {
    "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}.json"`,
    "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
  } });
});
authed.get("/components/:id/versions/:version", async c => {
  const componentId = id(c.req.param("id")), version = Number(c.req.param("version"));
  if (!Number.isSafeInteger(version) || version < 1) throw new LibraryError("Invalid version", 400);
  const [row] = await sql`SELECT v.snapshot, v.version, v.created_at FROM library_component_versions v
    JOIN library_components c ON c.id = v.component_id WHERE c.id = ${componentId}
    AND (c.owner_id = ${c.get("userId")} OR (c.is_public AND v.snapshot->>'isPublic' = 'true')) AND v.version = ${version}`;
  if (!row) throw new LibraryError("Version not found", 404);
  return c.json({ data: row });
});
authed.post("/components/:id/versions/:version/restore", async c => {
  const componentId = id(c.req.param("id"));
  const version = Number(c.req.param("version"));
  if (!Number.isSafeInteger(version) || version < 1) throw new LibraryError("Invalid version", 400);
  const [row] = await sql<{ snapshot: ComponentInput }[]>`SELECT v.snapshot FROM library_component_versions v
    JOIN library_components c ON c.id = v.component_id WHERE c.id = ${componentId}
    AND c.owner_id = ${c.get("userId")} AND v.version = ${version}`;
  if (!row) throw new LibraryError("Version not found", 404);
  const input = parse(componentInput, row.snapshot);
  return c.json({ data: await updateComponent(componentId, c.get("userId"), input) });
});

authed.get("/graph", async c => {
  const user = c.get("userId");
  const nodes = await sql`SELECT id, name, type, is_public FROM library_components
    WHERE owner_id = ${user} OR is_public ORDER BY updated_at DESC LIMIT 1000`;
  const ids = nodes.map(n => n.id as string);
  const links = ids.length ? await sql`SELECT component_id AS source, dependency_id AS target
    FROM library_component_dependencies WHERE component_id IN ${sql(ids)} AND dependency_id IN ${sql(ids)}` : [];
  return c.json({ data: { nodes, links, reachable: true } });
});

const collectionInput = z.object({
  name: z.string().trim().min(1).max(80), description: z.string().max(4000).default(""),
  isPublic: z.boolean().default(false),
});
authed.get("/collections", async c => {
  const filter = c.req.query("componentId");
  const componentId = filter === undefined ? null : id(filter);
  const rows = await sql`SELECT c.*, (SELECT count(*)::int FROM library_collection_items i
    WHERE i.collection_id = c.id) AS item_count, CASE WHEN ${componentId}::uuid IS NULL THEN NULL ELSE EXISTS (
      SELECT 1 FROM library_collection_items i WHERE i.collection_id = c.id AND i.component_id = ${componentId}::uuid)
    END AS has_component FROM library_collections c WHERE c.owner_id = ${c.get("userId")} ORDER BY c.updated_at DESC`;
  return c.json({ data: rows });
});
authed.post("/collections", async c => {
  const input = parse(collectionInput, await c.req.json().catch(() => null));
  const [row] = await sql`INSERT INTO library_collections(owner_id, name, description, is_public)
    VALUES (${c.get("userId")}, ${input.name}, ${input.description}, ${input.isPublic}) RETURNING *`;
  return c.json({ data: row }, 201);
});
authed.get("/collections/:id", async c => {
  const collectionId = id(c.req.param("id")), user = c.get("userId");
  const [row] = await sql`SELECT * FROM library_collections WHERE id = ${collectionId} AND (owner_id = ${user} OR is_public)`;
  if (!row) throw new LibraryError("Collection not found", 404);
  const items = await sql`SELECT c.id, c.name, c.description, c.type, c.is_public FROM library_collection_items i
    JOIN library_components c ON c.id = i.component_id WHERE i.collection_id = ${collectionId}
    AND (c.owner_id = ${user} OR c.is_public) ORDER BY i.created_at, c.id`;
  return c.json({ data: { ...row, items } });
});
authed.patch("/collections/:id", async c => {
  const input = parse(collectionInput.partial(), await c.req.json().catch(() => null));
  const [row] = await sql`UPDATE library_collections SET
    name = COALESCE(${input.name ?? null}, name),
    description = COALESCE(${input.description ?? null}, description),
    is_public = COALESCE(${input.isPublic ?? null}, is_public), updated_at = now()
    WHERE id = ${id(c.req.param("id"))} AND owner_id = ${c.get("userId")} RETURNING *`;
  if (!row) throw new LibraryError("Collection not found", 404);
  return c.json({ data: row });
});
authed.delete("/collections/:id", async c => {
  const rows = await sql`DELETE FROM library_collections WHERE id = ${id(c.req.param("id"))}
    AND owner_id = ${c.get("userId")} RETURNING id`;
  if (!rows.length) throw new LibraryError("Collection not found", 404);
  return c.json({ data: { id: rows[0]!.id } });
});
authed.post("/collections/:id/items", async c => {
  const collectionId = id(c.req.param("id")), user = c.get("userId");
  const componentId = parse(z.object({ componentId: uuid }), await c.req.json().catch(() => null)).componentId;
  await transact(async q => {
    const [collection] = await q`SELECT id FROM library_collections WHERE id = ${collectionId}
      AND owner_id = ${user} FOR UPDATE`;
    if (!collection) throw new LibraryError("Collection not found", 404);
    await readable(q, componentId, user);
    await q`INSERT INTO library_collection_items(collection_id, component_id) VALUES (${collectionId}, ${componentId})
      ON CONFLICT DO NOTHING`;
    await q`UPDATE library_collections SET updated_at = now() WHERE id = ${collectionId}`;
  });
  return c.json({ data: { componentId } }, 201);
});
authed.delete("/collections/:id/items/:componentId", async c => {
  const collectionId = id(c.req.param("id")), componentId = id(c.req.param("componentId")), user = c.get("userId");
  const [collection] = await sql`SELECT id FROM library_collections WHERE id = ${collectionId} AND owner_id = ${user}`;
  if (!collection) throw new LibraryError("Collection not found", 404);
  await sql`DELETE FROM library_collection_items WHERE collection_id = ${collectionId} AND component_id = ${componentId}`;
  return c.json({ data: { componentId } });
});

function normalizeOrigin(value: string): string {
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || /[\s;'"<>]/.test(url.origin) || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  } catch { throw new LibraryError("Invalid allowed origin", 400); }
}
function secureHtml(source: string, origins?: string[], requestOrigin?: string): Response {
  const framing = `; frame-ancestors ${origins === undefined ? "'none'" : origins.length ? origins.join(" ") : "*"}`;
  const headers: Record<string, string> = {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'${framing}`,
    "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Vary": "Origin",
    "Referrer-Policy": "no-referrer", "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
  if (requestOrigin && origins && (!origins.length || origins.includes(requestOrigin))) headers["Access-Control-Allow-Origin"] = requestOrigin;
  return new Response(source, { headers });
}
const embedInput = z.object({
  componentId: uuid, name: z.string().trim().max(60).default(""),
  allowedOrigins: z.array(z.string()).max(50).default([]), apiKeyRequired: z.boolean().default(false),
  theme: z.enum(["auto", "light", "dark"]).default("auto"),
  width: z.string().max(20).default("100%"), height: z.string().max(20).default("320"),
  props: z.record(z.unknown()).default({}),
});
authed.get("/embeds", async c => {
  const rows = await sql`SELECT id, slug, component_id, name, allowed_origins, theme, width, height, props_json, is_active, created_at,
    (api_key_hash IS NOT NULL) AS api_key_required FROM library_embeds WHERE owner_id = ${c.get("userId")} ORDER BY created_at DESC`;
  return c.json({ data: rows });
});
authed.get("/embeds/:id", async c => {
  const [row] = await sql`SELECT id, slug, component_id, name, allowed_origins, theme, width, height, props_json, is_active, created_at,
    (api_key_hash IS NOT NULL) AS api_key_required FROM library_embeds
    WHERE id = ${id(c.req.param("id"))} AND owner_id = ${c.get("userId")}`;
  if (!row) throw new LibraryError("Embed not found", 404);
  return c.json({ data: row });
});
authed.post("/embeds", async c => {
  const user = c.get("userId"), input = parse(embedInput, await c.req.json().catch(() => null));
  const origins = [...new Set(input.allowedOrigins.map(normalizeOrigin))];
  const key = input.apiKeyRequired ? randomBytes(32).toString("base64url") : null;
  const keyHash = key ? createHash("sha256").update(key).digest("hex") : null;
  const slug = randomBytes(18).toString("base64url");
  const [embed] = await transact(async q => {
    await q`SELECT pg_advisory_xact_lock(hashtextextended(${user}, 21))`;
    const [component] = await q<ComponentRow[]>`SELECT * FROM library_components WHERE id = ${input.componentId}
      AND (owner_id = ${user} OR is_public) FOR SHARE`;
    if (!component) throw new LibraryError("Component not found", 404);
    const bundle = await compile(component.source, component.language);
    const [count] = await q<{ count: number }[]>`SELECT count(*)::int AS count FROM library_embeds WHERE owner_id = ${user}`;
    if (count!.count >= 50) throw new LibraryError("Embed limit reached", 409);
    return q`INSERT INTO library_embeds(slug, owner_id, component_id, name, allowed_origins, api_key_hash, theme, width, height, props_json, bundle_js, bundle_version)
      VALUES (${slug}, ${user}, ${input.componentId}, ${input.name || component.name}, ${origins},
      ${keyHash}, ${input.theme}, ${input.width}, ${input.height}, ${JSON.stringify(input.props)}::text::jsonb, ${bundle}, ${component.version})
      RETURNING id, slug, name`;
  });
  return c.json({ data: { ...embed, apiKey: key } }, 201);
});
authed.patch("/embeds/:id", async c => {
  const input = parse(embedInput.omit({ componentId: true }).partial().extend({
    isActive: z.boolean().optional(), rotateKey: z.boolean().optional(),
  }), await c.req.json().catch(() => null));
  const origins = input.allowedOrigins ? [...new Set(input.allowedOrigins.map(normalizeOrigin))] : null;
  const key = input.rotateKey || input.apiKeyRequired === true ? randomBytes(32).toString("base64url") : null;
  const hash = key ? createHash("sha256").update(key).digest("hex") : null;
  const [row] = await sql`UPDATE library_embeds SET name = COALESCE(${input.name || null}, name),
    allowed_origins = COALESCE(${origins}::text[], allowed_origins), theme = COALESCE(${input.theme ?? null}, theme),
    width = COALESCE(${input.width ?? null}, width), height = COALESCE(${input.height ?? null}, height),
    props_json = COALESCE(${input.props === undefined ? null : JSON.stringify(input.props)}::text::jsonb, props_json),
    is_active = COALESCE(${input.isActive ?? null}, is_active),
    api_key_hash = CASE WHEN ${!!key} THEN ${hash} WHEN ${input.apiKeyRequired === false} THEN NULL ELSE api_key_hash END
    WHERE id = ${id(c.req.param("id"))} AND owner_id = ${c.get("userId")}
    RETURNING id, slug, name, is_active`;
  if (!row) throw new LibraryError("Embed not found", 404);
  return c.json({ data: { ...row, apiKey: key } });
});
authed.delete("/embeds/:id", async c => {
  const rows = await sql`DELETE FROM library_embeds WHERE id = ${id(c.req.param("id"))}
    AND owner_id = ${c.get("userId")} RETURNING id`;
  if (!rows.length) throw new LibraryError("Embed not found", 404);
  return c.json({ data: { id: rows[0]!.id } });
});

componentLibraryRoutes.options("/embed/:slug", async c => {
  const [row] = await sql`SELECT allowed_origins FROM library_embeds
    WHERE slug = ${c.req.param("slug")} AND is_active`;
  const origin = c.req.header("Origin");
  if (!row || !origin || (row.allowed_origins.length && !row.allowed_origins.includes(origin))) {
    return c.body(null, 403);
  }
  return c.body(null, 204, {
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "X-Embed-Key", "Vary": "Origin",
  });
});
componentLibraryRoutes.get("/embed/:slug", async c => {
  const [row] = await sql`SELECT e.allowed_origins, e.api_key_hash, e.bundle_js, e.props_json, e.theme, c.source, c.language
    FROM library_embeds e JOIN library_components c ON c.id = e.component_id
    WHERE e.slug = ${c.req.param("slug")} AND e.is_active AND (c.is_public OR c.owner_id = e.owner_id)`;
  if (!row || (["tsx", "jsx", "ts", "js"].includes(row.language) && !row.bundle_js)) throw new LibraryError("Embed not found", 404);
  const key = c.req.header("X-Embed-Key") ?? "";
  if (row.api_key_hash && createHash("sha256").update(key).digest("hex") !== row.api_key_hash) {
    return c.json({ error: "Embed key required" }, 401);
  }
  const origins = row.allowed_origins as string[];
  let origin = c.req.header("Origin");
  if (!origin && c.req.header("Referer")) {
    try { origin = new URL(c.req.header("Referer")!).origin; } catch { /* invalid referrer */ }
  }
  if (origins.length && (!origin || !origins.includes(origin))) return c.json({ error: "Origin not allowed" }, 403);
  const document = componentDocument(row.source, row.language as LibraryLanguage, row.bundle_js, row.props_json, row.theme);
  return secureHtml(document, origins, origin);
});

componentLibraryRoutes.route("/", authed);
