/**
 * Project sharing controls (Lovable parity):
 *
 *   PUT  /sharing/:id/share-password   { password | null }   admin: require a password on the share link
 *   POST /sharing/:id/share-access      { password }          anyone signed in with the password joins the project
 *   PUT  /sharing/:id/remix-settings    { enabled }           admin: allow "public remixing" by link
 *   POST /sharing/:id/transfer          { email }             hand project ownership to a collaborator
 *
 * Run tests: node --experimental-test-module-mocks --import tsx --test services/api/src/routes/__tests__/project-sharing.test.ts
 */
import { Hono } from "hono";
import { z } from "zod";
import { sql } from "../db/index.js";
import { userQueries } from "@orbin/db";
import type { AuthEnv } from "../middleware/auth.js";
import { authMiddlewareWithRls } from "../middleware/rls.js";
import { requireProjectAccess, isRoleAtLeast } from "./projects/helpers.js";
import { hashSharePassword, verifySharePassword } from "../lib/share-password.js";

const users = userQueries(sql);
const projectSharingRoutes = new Hono<AuthEnv>({ strict: false });
// Auth + row-level-security context is applied per route (user lookups need the
// RLS session setting); share-info stays public for signed-out visitors.

// ─── Brute-force limiter: 10 wrong attempts per project per user per 10 min ──
const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 10 * 60_000;

function isLocked(key: string): boolean {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(key: string): void {
  const entry = attempts.get(key);
  if (!entry || Date.now() > entry.resetAt) attempts.set(key, { count: 1, resetAt: Date.now() + WINDOW_MS });
  else entry.count += 1;
}

// Periodically drop stale entries so the map cannot grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of attempts) if (now > entry.resetAt) attempts.delete(key);
}, 60_000).unref();

// ─── Helpers ───────────────────────────────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A share link opens the project when it is public, or when it is protected by a share
 *  password — a private project with a password can be shared without being listed in Discover. */
function isShareable(row: { visibility: string; share_password_hash: string | null } | undefined) {
  return !!row && (row.visibility === "public" || row.share_password_hash !== null);
}

async function getSharingColumns(projectId: string) {
  if (!UUID_RE.test(projectId)) return undefined; // malformed id: "not found", never a cast error
  const [row] = await sql<{ visibility: string; share_password_hash: string | null; remix_enabled: boolean }[]>`
    SELECT visibility, share_password_hash, remix_enabled FROM projects WHERE id = ${projectId}::uuid AND deleted_at IS NULL
  `;
  return row;
}

/** Admin-level access to the project (workspace admin/owner or project owner/admin collaborator). */
async function requireAdmin(c: { get: (k: "userId") => string; req: { param: (n: string) => string }; json: (b: unknown, s?: 200 | 400 | 403 | 404 | 409) => unknown }, projectId: string) {
  if (!UUID_RE.test(projectId)) return { error: "Project not found", status: 404 as const };
  const access = await requireProjectAccess(c.get("userId"), projectId);
  if (!access) return { error: "Project not found", status: 404 as const };
  if (!isRoleAtLeast(access.role, "admin")) return { error: "Only project owners and admins can change sharing settings", status: 403 as const };
  return { access };
}

/** Public, unauthenticated hint so the share page knows what to ask for. */
projectSharingRoutes.get("/:id/share-info", async (c) => {
  const id = c.req.param("id");
  const row = await getSharingColumns(id);
  if (!row || !isShareable(row)) return c.json({ error: "Project not found" }, 404);
  return c.json({ data: { passwordRequired: !!row.share_password_hash, remixEnabled: row.remix_enabled } });
});

// ─── Share password ────────────────────────────────────────
const passwordSchema = z.object({
  password: z.union([z.string().min(6, "Use at least 6 characters").max(128), z.null()]),
});

projectSharingRoutes.put("/:id/share-password", authMiddlewareWithRls, async (c) => {
  const id = c.req.param("id");
  const gate = await requireAdmin(c, id);
  if ("error" in gate) return c.json({ error: gate.error }, gate.status);

  const parsed = passwordSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Invalid password" }, 400);

  const value = parsed.data.password;
  await sql`
    UPDATE projects
    SET share_password_hash = ${value === null ? null : hashSharePassword(value)}, updated_at = now()
    WHERE id = ${id}::uuid
  `;
  return c.json({ data: { passwordRequired: value !== null } });
});

// ─── Join with the share password ──────────────────────────
projectSharingRoutes.post("/:id/share-access", authMiddlewareWithRls, async (c) => {
  const id = c.req.param("id");
  const userId = c.get("userId");
  const key = `${id}:${userId}`;

  const row = await getSharingColumns(id);
  if (!row || !isShareable(row)) return c.json({ error: "Project not found" }, 404);

  if (row.share_password_hash) {
    if (isLocked(key)) return c.json({ error: "Too many attempts. Try again in a few minutes." }, 429);
    const body = (await c.req.json().catch(() => ({}))) as { password?: string };
    if (typeof body.password !== "string" || !verifySharePassword(body.password, row.share_password_hash)) {
      recordFailure(key);
      return c.json({ error: "That password is not correct", code: "INVALID_SHARE_PASSWORD" }, 403);
    }
  }

  await sql`
    INSERT INTO project_collaborators (project_id, user_id, role)
    VALUES (${id}::uuid, ${userId}, 'editor')
    ON CONFLICT (project_id, user_id) DO NOTHING
  `;
  return c.json({ data: { granted: true, projectId: id } });
});

// ─── Public remixing ───────────────────────────────────────
projectSharingRoutes.put("/:id/remix-settings", authMiddlewareWithRls, async (c) => {
  const id = c.req.param("id");
  const gate = await requireAdmin(c, id);
  if ("error" in gate) return c.json({ error: gate.error }, gate.status);

  const parsed = z.object({ enabled: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "enabled must be true or false" }, 400);

  await sql`UPDATE projects SET remix_enabled = ${parsed.data.enabled}, updated_at = now() WHERE id = ${id}::uuid`;
  return c.json({ data: { remixEnabled: parsed.data.enabled } });
});

// ─── Ownership transfer ────────────────────────────────────
/**
 * Makes an existing collaborator the project's owner. The previous owner
 * collaborator (if any) is demoted to admin. Workspace membership is not
 * changed — the target must already have access to the project.
 */
projectSharingRoutes.post("/:id/transfer", authMiddlewareWithRls, async (c) => {
  const id = c.req.param("id");
  const userId = c.get("userId");
  const gate = await requireAdmin(c, id);
  if ("error" in gate) return c.json({ error: gate.error }, gate.status);

  const parsed = z.object({ email: z.string().trim().email().max(254) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Enter the email of a collaborator" }, 400);

  const target = await users.findByEmailForInvite(parsed.data.email.toLowerCase());
  if (!target) return c.json({ error: "That person needs an Orbin account before they can own a project" }, 404);
  if (target.id === userId) return c.json({ error: "You already own this project" }, 409);

  const [collab] = await sql<{ role: string }[]>`
    SELECT role FROM project_collaborators WHERE project_id = ${id}::uuid AND user_id = ${target.id}
  `;
  if (!collab) return c.json({ error: "Invite them to the project first, then transfer ownership" }, 400);
  if (collab.role === "owner") return c.json({ error: "They already own this project" }, 409);

  await sql.begin(async (tx) => {
    const txn = tx as unknown as typeof sql;
    await txn`UPDATE project_collaborators SET role = 'admin' WHERE project_id = ${id}::uuid AND role = 'owner' AND user_id <> ${target.id}`;
    await txn`UPDATE project_collaborators SET role = 'owner' WHERE project_id = ${id}::uuid AND user_id = ${target.id}`;
  });

  return c.json({ data: { projectId: id, ownerId: target.id, ownerEmail: target.email } });
});

export { projectSharingRoutes };
