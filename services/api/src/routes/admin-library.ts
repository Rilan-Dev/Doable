import { randomBytes, createHash } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { sql } from "../db/index.js";
import { authMiddleware, type AuthEnv } from "../middleware/auth.js";
import { platformAdminMiddleware } from "../middleware/platform-admin.js";
import { recordAdminAction } from "../admin/audit-log.js";
import { LibraryError, updateComponent } from "./component-library.js";

export const adminLibraryRoutes = new Hono<AuthEnv>({ strict: false });
adminLibraryRoutes.use("*", authMiddleware, platformAdminMiddleware);
adminLibraryRoutes.onError((error, c) => {
  if (error instanceof LibraryError) return c.json({ error: error.message }, error.status);
  console.error("[admin-library]", error);
  return c.json({ error: "Library moderation failed" }, 500);
});

const uuid = z.string().uuid();
function identifier(value: string | undefined) {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw new LibraryError("Not found", 404);
  return parsed.data;
}
function pagination(query: (key: string) => string | undefined) {
  const limit = Math.min(100, Math.max(1, Math.floor(Number(query("limit")) || 30)));
  const offset = Math.min(1_000_000, Math.max(0, Math.floor(Number(query("offset")) || 0)));
  return { limit, offset, search: `%${(query("q") ?? "").slice(0, 100)}%` };
}
async function input<S extends z.ZodTypeAny>(schema: S, request: Request): Promise<z.output<S>> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new LibraryError("Invalid moderation fields", 400);
  return parsed.data;
}

adminLibraryRoutes.get("/components", async c => {
  const { limit, offset, search } = pagination(key => c.req.query(key));
  const rows = await sql`SELECT c.id, c.name, c.type, c.category, c.is_public, c.featured, c.view_count::text AS view_count,
    c.version, c.created_at, c.owner_id, u.display_name AS owner_name, u.email AS owner_email
    FROM library_components c JOIN users u ON u.id = c.owner_id
    WHERE c.name ILIKE ${search} OR c.description ILIKE ${search}
    ORDER BY c.created_at DESC, c.id DESC LIMIT ${limit + 1} OFFSET ${offset}`;
  await recordAdminAction(c, { action: "library.components.list", details: { offset, limit } });
  return c.json({ data: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null });
});
adminLibraryRoutes.patch("/components/:id", async c => {
  const id = identifier(c.req.param("id"));
  const fields = await input(z.object({ isPublic: z.boolean().optional(), featured: z.boolean().optional(),
    category: z.string().trim().max(80).optional() }).strict().refine(v => Object.keys(v).length > 0), c.req.raw);
  const [target] = await sql`SELECT owner_id FROM library_components WHERE id = ${id}`;
  if (!target) throw new LibraryError("Component not found", 404);
  const { featured, ...changes } = fields;
  const result = await updateComponent(id, target.owner_id, changes, { featured });
  await recordAdminAction(c, { action: "library.component.update", resourceType: "library_component", resourceId: id,
    targetUserId: target.owner_id, details: fields });
  return c.json({ data: result });
});
adminLibraryRoutes.delete("/components/:id", async c => {
  const id = identifier(c.req.param("id"));
  const [target] = await sql`DELETE FROM library_components WHERE id = ${id} RETURNING owner_id, name`;
  if (!target) throw new LibraryError("Component not found", 404);
  await recordAdminAction(c, { action: "library.component.delete", resourceType: "library_component", resourceId: id,
    targetUserId: target.owner_id, details: { name: target.name } });
  return c.json({ data: { deleted: true } });
});
adminLibraryRoutes.get("/embeds", async c => {
  const { limit, offset, search } = pagination(key => c.req.query(key));
  const rows = await sql`SELECT e.id, e.slug, e.name, e.is_active, e.created_at, e.owner_id,
    (e.api_key_hash IS NOT NULL) AS api_key_required, c.name AS component_name,
    u.display_name AS owner_name, u.email AS owner_email FROM library_embeds e
    JOIN library_components c ON c.id = e.component_id JOIN users u ON u.id = e.owner_id
    WHERE e.name ILIKE ${search} OR c.name ILIKE ${search}
    ORDER BY e.created_at DESC, e.id DESC LIMIT ${limit + 1} OFFSET ${offset}`;
  await recordAdminAction(c, { action: "library.embeds.list", details: { offset, limit } });
  return c.json({ data: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null });
});
adminLibraryRoutes.patch("/embeds/:id", async c => {
  const id = identifier(c.req.param("id"));
  const fields = await input(z.object({ isActive: z.boolean().optional(), apiKeyRequired: z.boolean().optional() })
    .strict().refine(v => Object.keys(v).length > 0), c.req.raw);
  const key = fields.apiKeyRequired === true ? randomBytes(32).toString("base64url") : null;
  const hash = key ? createHash("sha256").update(key).digest("hex") : null;
  const result = await sql.begin(async q => {
    // postgres.js transaction objects are callable SQL tags at runtime.
    const tx = q as unknown as typeof sql;
    const [target] = await tx`SELECT owner_id, api_key_hash FROM library_embeds WHERE id = ${id} FOR UPDATE`;
    if (!target) throw new LibraryError("Embed not found", 404);
    const issuedKey = fields.apiKeyRequired === true && !target.api_key_hash ? key : null;
    const [row] = await tx`UPDATE library_embeds SET is_active = COALESCE(${fields.isActive ?? null}::boolean, is_active),
      api_key_hash = CASE WHEN ${fields.apiKeyRequired === false} THEN NULL
        WHEN ${!!issuedKey} THEN ${hash} ELSE api_key_hash END WHERE id = ${id}
      RETURNING id, slug, name, is_active, (api_key_hash IS NOT NULL) AS api_key_required`;
    return { row, ownerId: target.owner_id as string, issuedKey };
  });
  await recordAdminAction(c, { action: "library.embed.update", resourceType: "library_embed", resourceId: id,
    targetUserId: result.ownerId, details: fields });
  return c.json({ data: { ...result.row, ...(result.issuedKey ? { apiKey: result.issuedKey } : {}) } });
});
adminLibraryRoutes.delete("/embeds/:id", async c => {
  const id = identifier(c.req.param("id"));
  const [target] = await sql`DELETE FROM library_embeds WHERE id = ${id} RETURNING owner_id, name`;
  if (!target) throw new LibraryError("Embed not found", 404);
  await recordAdminAction(c, { action: "library.embed.delete", resourceType: "library_embed", resourceId: id,
    targetUserId: target.owner_id, details: { name: target.name } });
  return c.json({ data: { deleted: true } });
});
