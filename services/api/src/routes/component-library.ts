import { Hono } from "hono";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import type postgres from "postgres";
import { sql } from "../db/index.js";
import { authMiddleware, type AuthEnv } from "../middleware/auth.js";
import { isProjectIdValid } from "./projects/helpers.js";

export const componentLibraryRoutes = new Hono<AuthEnv>({ strict: false });

class LibraryError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409) { super(message); }
}
componentLibraryRoutes.onError((error, c) => {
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
  tags: string[]; is_public: boolean; version: number; created_at: Date; updated_at: Date;
};

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new LibraryError(
    "Invalid request fields: " + parsed.error.issues.map(issue => issue.path.join(".") || "body").join(", "), 400,
  );
  return parsed.data;
}
function id(value: string | undefined): string {
  if (!value || !isProjectIdValid(value)) throw new LibraryError("Not found", 404);
  return value;
}
function asComponent(row: ComponentRow, deps: string[]) {
  return {
    id: row.id, ownerId: row.owner_id, projectId: row.project_id, forkedFromId: row.forked_from_id,
    name: row.name, description: row.description, type: row.type, language: row.language,
    source: row.source, schema: row.schema_json, props: row.props_json, tags: row.tags,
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
async function readable(q: Query, componentId: string, userId: string): Promise<ComponentRow> {
  const [row] = await q<ComponentRow[]>`SELECT * FROM library_components
    WHERE id = ${componentId} AND (owner_id = ${userId} OR is_public)`;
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
async function updateComponent(componentId: string, userId: string, input: Partial<ComponentInput>) {
  return transact(async q => {
    const [row] = await q<ComponentRow[]>`SELECT * FROM library_components
      WHERE id = ${componentId} AND owner_id = ${userId} FOR UPDATE`;
    if (!row) throw new LibraryError("Component not found", 404);
    const deps = input.deps ?? await dependencies(q, componentId);
    const isPublic = input.isPublic ?? row.is_public;
    await validateDeps(q, deps, userId, isPublic, componentId);
    const [updated] = await q<ComponentRow[]>`UPDATE library_components SET
      name = ${input.name ?? row.name}, description = ${input.description ?? row.description},
      type = ${input.type ?? row.type}, language = ${input.language ?? row.language},
      source = ${input.source ?? row.source}, schema_json = ${JSON.stringify(input.schema ?? row.schema_json)}::text::jsonb,
      props_json = ${JSON.stringify(input.props ?? row.props_json)}::text::jsonb,
      tags = ${input.tags ?? row.tags}, is_public = ${isPublic}, version = version + 1, updated_at = now()
      WHERE id = ${componentId} RETURNING *`;
    await replaceDeps(q, componentId, deps);
    await saveVersion(q, updated!, deps);
    return asComponent(updated!, deps);
  });
}

componentLibraryRoutes.get("/gallery", async c => {
  const limit = Math.min(100, Math.max(1, Math.floor(Number(c.req.query("limit")) || 20)));
  const search = (c.req.query("q") ?? "").slice(0, 100);
  const rows = await sql<{ id: string; name: string; description: string; type: string; language: string; tags: string[]; version: number }[]>`
    SELECT id, name, description, type, language, tags, version FROM library_components
    WHERE is_public AND (name ILIKE ${"%" + search + "%"} OR description ILIKE ${"%" + search + "%"})
    ORDER BY updated_at DESC, id LIMIT ${limit}`;
  return c.json({ data: rows });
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
      (owner_id, project_id, forked_from_id, name, description, type, language, source, schema_json, props_json, tags, is_public)
      VALUES (${user}, ${input.projectId ?? null}, ${input.forkedFromId ?? null}, ${input.name}, ${input.description},
      ${input.type}, ${input.language}, ${input.source}, ${JSON.stringify(input.schema)}::text::jsonb,
      ${JSON.stringify(input.props)}::text::jsonb, ${input.tags}, ${input.isPublic}) RETURNING *`;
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
  if (row.owner_id !== c.get("userId")) throw new LibraryError("Component not found", 404);
  const versions = await sql`SELECT version, created_at FROM library_component_versions
    WHERE component_id = ${componentId} ORDER BY version DESC`;
  return c.json({ data: versions });
});
authed.get("/components/:id/render", async c => {
  const row = await readable(sql, id(c.req.param("id")), c.get("userId"));
  if (row.language !== "html") throw new LibraryError("Only HTML components can be rendered", 400);
  return secureHtml(row.source);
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
  const rows = await sql`SELECT c.*, (SELECT count(*)::int FROM library_collection_items i
    WHERE i.collection_id = c.id) AS item_count FROM library_collections c
    WHERE c.owner_id = ${c.get("userId")} ORDER BY c.updated_at DESC`;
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
    const component = await readable(q, input.componentId, user);
    if (component.language !== "html") throw new LibraryError("Only HTML components can be embedded", 400);
    const [count] = await q<{ count: number }[]>`SELECT count(*)::int AS count FROM library_embeds WHERE owner_id = ${user}`;
    if (count!.count >= 50) throw new LibraryError("Embed limit reached", 409);
    return q`INSERT INTO library_embeds(slug, owner_id, component_id, name, allowed_origins, api_key_hash, theme, width, height, props_json)
      VALUES (${slug}, ${user}, ${input.componentId}, ${input.name || component.name}, ${origins},
      ${keyHash}, ${input.theme}, ${input.width}, ${input.height}, ${JSON.stringify(input.props)}::text::jsonb)
      RETURNING id, slug, name`;
  });
  return c.json({ data: { ...embed, apiKey: key } }, 201);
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
  const [row] = await sql`SELECT e.allowed_origins, e.api_key_hash, c.source, c.language
    FROM library_embeds e JOIN library_components c ON c.id = e.component_id
    WHERE e.slug = ${c.req.param("slug")} AND e.is_active AND (c.is_public OR c.owner_id = e.owner_id)`;
  if (!row || row.language !== "html") throw new LibraryError("Embed not found", 404);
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
  return secureHtml(row.source as string, origins, origin);
});

componentLibraryRoutes.route("/", authed);
