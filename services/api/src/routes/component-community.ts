import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type postgres from "postgres";
import { sql } from "../db/index.js";
import { authMiddleware, optionalAuthMiddleware, type AuthEnv } from "../middleware/auth.js";

export const componentCommunityRoutes = new Hono<AuthEnv>({ strict: false });
const uuid = z.string().uuid();
const content = z.string().trim().min(1).max(4000);
const kinds = ["comment", "reply", "rating", "follow", "design_comment"] as const;
const preferences = z.object(Object.fromEntries(kinds.map(k => [k, z.boolean().optional()]))).strict();
type Query = postgres.Sql;
type Kind = typeof kinds[number];
function id(value: string | undefined) {
  if (!uuid.safeParse(value).success) throw new HTTPException(404, { message: "Not found" });
  return value!;
}
function viewer(value: string) { return uuid.safeParse(value).success ? value : null; }
async function body<S extends z.ZodTypeAny>(schema: S, request: Request): Promise<z.output<S>> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new HTTPException(400, { message: "Invalid request fields" });
  return parsed.data;
}
async function visible(q: Query, componentId: string, user: string | null, publicOnly = false) {
  const [row] = await q<{ id: string; owner_id: string; is_public: boolean }[]>`SELECT id, owner_id, is_public
    FROM library_components WHERE id = ${componentId} AND (is_public OR (NOT ${publicOnly} AND owner_id = ${user}::uuid))`;
  if (!row) throw new HTTPException(404, { message: "Component not found" });
  return row;
}
async function notify(q: Query, recipient: string | null, actor: string, kind: Kind, componentId: string | null = null) {
  if (!recipient || recipient === actor) return;
  await q`INSERT INTO library_notifications(user_id, actor_id, component_id, kind)
    SELECT ${recipient}, ${actor}, ${componentId}, ${kind}
    WHERE COALESCE((SELECT (preferences ->> ${kind})::boolean FROM library_notification_preferences
      WHERE user_id = ${recipient}), true)`;
}
async function transaction<T>(fn: (q: Query) => Promise<T>): Promise<T> {
  return sql.begin(tx => fn(tx as unknown as Query)) as Promise<T>;
}

componentCommunityRoutes.post("/components/:id/view", authMiddleware, async c => {
  const componentId = id(c.req.param("id")), user = c.get("userId");
  await transaction(async q => {
    const component = await visible(q, componentId, user, true);
    if (component.owner_id === user) return;
    const inserted = await q`INSERT INTO library_views(component_id, user_id) VALUES (${componentId}, ${user})
      ON CONFLICT DO NOTHING RETURNING user_id`;
    if (inserted.length) await q`UPDATE library_components SET view_count = view_count + 1 WHERE id = ${componentId}`;
  });
  return c.json({ data: { recorded: true } });
});
componentCommunityRoutes.get("/library/capabilities", authMiddleware, async c => {
  const [user] = await sql`SELECT is_platform_admin FROM users WHERE id = ${c.get("userId")}`;
  return c.json({ data: { canFeature: Boolean(user?.is_platform_admin) } });
});
componentCommunityRoutes.put("/library/components/:id/featured", authMiddleware, async c => {
  const user = c.get("userId"), componentId = id(c.req.param("id"));
  const { featured } = await body(z.object({ featured: z.boolean() }), c.req.raw);
  const [admin] = await sql`SELECT id FROM users WHERE id = ${user} AND is_platform_admin`;
  if (!admin) throw new HTTPException(403, { message: "Administrator access required" });
  const [row] = await sql`UPDATE library_components SET featured = ${featured} WHERE id = ${componentId} AND is_public RETURNING id, featured`;
  if (!row) throw new HTTPException(404, { message: "Component not found" });
  return c.json({ data: row });
});

componentCommunityRoutes.get("/components/:id/ratings", optionalAuthMiddleware, async c => {
  const componentId = id(c.req.param("id")), user = viewer(c.get("userId"));
  await visible(sql, componentId, user, true);
  const [summary] = await sql`SELECT count(*)::int AS count, COALESCE(avg(rating), 0)::float AS average,
    max(rating) FILTER (WHERE user_id = ${user}::uuid) AS my_rating FROM library_ratings WHERE component_id = ${componentId}`;
  const distribution = await sql`SELECT n AS rating, count(r.rating)::int AS count FROM generate_series(1, 5) n
    LEFT JOIN library_ratings r ON r.component_id = ${componentId} AND r.rating = n GROUP BY n ORDER BY n`;
  return c.json({ data: { ...summary, distribution } });
});
componentCommunityRoutes.put("/components/:id/ratings", authMiddleware, async c => {
  const componentId = id(c.req.param("id")), user = c.get("userId");
  const { rating } = await body(z.object({ rating: z.number().int().min(1).max(5) }), c.req.raw);
  await transaction(async q => {
    const component = await visible(q, componentId, user, true);
    const inserted = await q`INSERT INTO library_ratings(component_id, user_id, rating) VALUES (${componentId}, ${user}, ${rating})
      ON CONFLICT DO NOTHING RETURNING user_id`;
    if (inserted.length) await notify(q, component.owner_id, user, "rating", componentId);
    else await q`UPDATE library_ratings SET rating = ${rating}, updated_at = now()
      WHERE component_id = ${componentId} AND user_id = ${user}`;
  });
  return c.json({ data: { rating } });
});
componentCommunityRoutes.delete("/components/:id/ratings", authMiddleware, async c => {
  await sql`DELETE FROM library_ratings WHERE component_id = ${id(c.req.param("id"))} AND user_id = ${c.get("userId")}`;
  return c.json({ data: { removed: true } });
});
componentCommunityRoutes.get("/components/:id/comments", optionalAuthMiddleware, async c => {
  const componentId = id(c.req.param("id")), user = viewer(c.get("userId"));
  await visible(sql, componentId, user, true);
  const rows = await sql`SELECT m.*, u.display_name AS author_name, u.avatar_url AS author_avatar,
    (SELECT count(*)::int FROM library_comment_likes l WHERE l.comment_id = m.id) AS like_count,
    EXISTS(SELECT 1 FROM library_comment_likes l WHERE l.comment_id = m.id AND l.user_id = ${user}::uuid) AS liked
    FROM library_comments m JOIN users u ON u.id = m.author_id WHERE m.component_id = ${componentId}
    ORDER BY m.created_at, m.id LIMIT 1000`;
  return c.json({ data: rows });
});
componentCommunityRoutes.post("/components/:id/comments", authMiddleware, async c => {
  const componentId = id(c.req.param("id")), user = c.get("userId");
  const input = await body(z.object({ content, parentId: uuid.nullish() }), c.req.raw);
  const row = await transaction(async q => {
    const component = await visible(q, componentId, user, true);
    let recipient = component.owner_id;
    if (input.parentId) {
      const [parent] = await q`SELECT author_id FROM library_comments WHERE id = ${input.parentId} AND component_id = ${componentId}`;
      if (!parent) throw new HTTPException(404, { message: "Parent comment not found" });
      recipient = parent.author_id;
    }
    const [comment] = await q`INSERT INTO library_comments(component_id, author_id, parent_id, content)
      VALUES (${componentId}, ${user}, ${input.parentId ?? null}, ${input.content}) RETURNING *`;
    await notify(q, recipient, user, input.parentId ? "reply" : "comment", componentId);
    return comment;
  });
  return c.json({ data: row }, 201);
});
componentCommunityRoutes.patch("/library/comments/:id", authMiddleware, async c => {
  const input = await body(z.object({ content }), c.req.raw);
  const [row] = await sql`UPDATE library_comments SET content = ${input.content}, updated_at = now()
    WHERE id = ${id(c.req.param("id"))} AND author_id = ${c.get("userId")} RETURNING *`;
  if (!row) throw new HTTPException(404, { message: "Comment not found" });
  return c.json({ data: row });
});
componentCommunityRoutes.delete("/library/comments/:id", authMiddleware, async c => {
  const [row] = await sql`DELETE FROM library_comments WHERE id = ${id(c.req.param("id"))}
    AND author_id = ${c.get("userId")} RETURNING id`;
  if (!row) throw new HTTPException(404, { message: "Comment not found" });
  return c.json({ data: row });
});
for (const method of ["put", "delete"] as const) {
  componentCommunityRoutes[method]("/library/comments/:id/like", authMiddleware, async c => {
    const commentId = id(c.req.param("id")), user = c.get("userId");
    const [comment] = await sql`SELECT m.id FROM library_comments m JOIN library_components c ON c.id = m.component_id
      WHERE m.id = ${commentId} AND c.is_public`;
    if (!comment) throw new HTTPException(404, { message: "Comment not found" });
    if (method === "put") await sql`INSERT INTO library_comment_likes(comment_id, user_id) VALUES (${commentId}, ${user}) ON CONFLICT DO NOTHING`;
    else await sql`DELETE FROM library_comment_likes WHERE comment_id = ${commentId} AND user_id = ${user}`;
    return c.json({ data: { liked: method === "put" } });
  });
}

componentCommunityRoutes.get("/components/:id/design-comments", optionalAuthMiddleware, async c => {
  const componentId = id(c.req.param("id"));
  await visible(sql, componentId, viewer(c.get("userId")));
  const rows = await sql`SELECT m.*, u.display_name AS author_name FROM library_design_comments m
    JOIN users u ON u.id = m.author_id WHERE m.component_id = ${componentId} ORDER BY m.created_at, m.id LIMIT 1000`;
  return c.json({ data: rows });
});
componentCommunityRoutes.post("/components/:id/design-comments", authMiddleware, async c => {
  const componentId = id(c.req.param("id")), user = c.get("userId");
  const input = await body(z.object({ content, x: z.number().min(0).max(1), y: z.number().min(0).max(1), parentId: uuid.nullish() }), c.req.raw);
  const row = await transaction(async q => {
    const component = await visible(q, componentId, user);
    if (input.parentId) {
      const [parent] = await q`SELECT id FROM library_design_comments WHERE id = ${input.parentId} AND component_id = ${componentId}`;
      if (!parent) throw new HTTPException(404, { message: "Parent comment not found" });
    }
    const [comment] = await q`INSERT INTO library_design_comments(component_id, author_id, parent_id, x, y, content)
      VALUES (${componentId}, ${user}, ${input.parentId ?? null}, ${input.x}, ${input.y}, ${input.content}) RETURNING *`;
    await notify(q, component.owner_id, user, "design_comment", componentId);
    return comment;
  });
  return c.json({ data: row }, 201);
});
componentCommunityRoutes.patch("/library/design-comments/:id", authMiddleware, async c => {
  const user = c.get("userId"), input = await body(z.object({ content: content.optional(), resolved: z.boolean().optional() }), c.req.raw);
  const [row] = await sql`UPDATE library_design_comments m SET content = COALESCE(${input.content ?? null}, m.content),
    resolved = COALESCE(${input.resolved ?? null}, m.resolved), updated_at = now()
    FROM library_components c WHERE m.id = ${id(c.req.param("id"))} AND c.id = m.component_id
    AND (m.author_id = ${user} OR c.owner_id = ${user}) AND (${input.content === undefined} OR m.author_id = ${user}) RETURNING m.*`;
  if (!row) throw new HTTPException(404, { message: "Design comment not found" });
  return c.json({ data: row });
});
componentCommunityRoutes.delete("/library/design-comments/:id", authMiddleware, async c => {
  const user = c.get("userId");
  const [row] = await sql`DELETE FROM library_design_comments m USING library_components c
    WHERE m.id = ${id(c.req.param("id"))} AND c.id = m.component_id AND (m.author_id = ${user} OR c.owner_id = ${user}) RETURNING m.id`;
  if (!row) throw new HTTPException(404, { message: "Design comment not found" });
  return c.json({ data: row });
});

componentCommunityRoutes.get("/library/users/:id", optionalAuthMiddleware, async c => {
  const target = id(c.req.param("id")), user = viewer(c.get("userId"));
  const [row] = await sql`SELECT u.id, u.display_name, u.avatar_url,
    (SELECT count(*)::int FROM library_follows WHERE followed_id = u.id) AS followers,
    (SELECT count(*)::int FROM library_follows WHERE follower_id = u.id) AS following,
    EXISTS(SELECT 1 FROM library_follows WHERE follower_id = ${user}::uuid AND followed_id = u.id) AS is_following
    FROM users u WHERE u.id = ${target}`;
  if (!row) throw new HTTPException(404, { message: "User not found" });
  return c.json({ data: row });
});
componentCommunityRoutes.put("/library/users/:id/follow", authMiddleware, async c => {
  const target = id(c.req.param("id")), user = c.get("userId");
  if (target === user) throw new HTTPException(400, { message: "Cannot follow yourself" });
  await transaction(async q => {
    const [found] = await q`SELECT id FROM users WHERE id = ${target}`;
    if (!found) throw new HTTPException(404, { message: "User not found" });
    const inserted = await q`INSERT INTO library_follows(follower_id, followed_id) VALUES (${user}, ${target}) ON CONFLICT DO NOTHING RETURNING follower_id`;
    if (inserted.length) await notify(q, target, user, "follow");
  });
  return c.json({ data: { following: true } });
});
componentCommunityRoutes.delete("/library/users/:id/follow", authMiddleware, async c => {
  await sql`DELETE FROM library_follows WHERE follower_id = ${c.get("userId")} AND followed_id = ${id(c.req.param("id"))}`;
  return c.json({ data: { following: false } });
});
componentCommunityRoutes.get("/library/notifications", authMiddleware, async c => {
  const rows = await sql`SELECT n.*, u.display_name AS actor_name, c.name AS component_name FROM library_notifications n
    LEFT JOIN users u ON u.id = n.actor_id LEFT JOIN library_components c ON c.id = n.component_id
    WHERE n.user_id = ${c.get("userId")} AND (n.component_id IS NULL OR c.is_public OR c.owner_id = ${c.get("userId")})
    ORDER BY n.created_at DESC LIMIT 200`;
  return c.json({ data: rows });
});
componentCommunityRoutes.patch("/library/notifications", authMiddleware, async c => {
  const { ids } = await body(z.object({ ids: z.array(uuid).max(200).optional() }), c.req.raw);
  const user = c.get("userId");
  if (ids) {
    if (ids.length) await sql`UPDATE library_notifications SET is_read = true WHERE user_id = ${user} AND id IN ${sql(ids)}`;
  } else await sql`UPDATE library_notifications SET is_read = true WHERE user_id = ${user}`;
  return c.json({ data: { updated: true } });
});
componentCommunityRoutes.get("/library/notification-preferences", authMiddleware, async c => {
  const [row] = await sql`SELECT preferences FROM library_notification_preferences WHERE user_id = ${c.get("userId")}`;
  return c.json({ data: { ...Object.fromEntries(kinds.map(k => [k, true])), ...row?.preferences } });
});
componentCommunityRoutes.put("/library/notification-preferences", authMiddleware, async c => {
  const input = await body(preferences, c.req.raw);
  await sql`INSERT INTO library_notification_preferences(user_id, preferences) VALUES (${c.get("userId")}, ${JSON.stringify(input)}::text::jsonb)
    ON CONFLICT (user_id) DO UPDATE SET preferences = library_notification_preferences.preferences || EXCLUDED.preferences`;
  return c.json({ data: input });
});
