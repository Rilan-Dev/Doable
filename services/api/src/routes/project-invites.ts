/**
 * Project invitations — share a project with anyone by email.
 *
 *   POST   /projects/:id/invites            invite (adds registered users directly,
 *                                          otherwise creates an emailed invitation)
 *   GET    /projects/:id/invites            pending invitations
 *   DELETE /projects/:id/invites/:inviteId  revoke
 *   GET    /invites/project/:token          public invitation details
 *   POST   /invites/project/accept          accept with the matching account
 *
 * Run tests: node --experimental-test-module-mocks --import tsx --test services/api/src/routes/__tests__/project-invites.test.ts
 */
import { Hono } from "hono";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { sql } from "../db/index.js";
import { userQueries } from "@orbin/db";
import { authMiddleware, type AuthEnv } from "../middleware/auth.js";
import { requireProjectAccess, isRoleAtLeast, workspacesQ } from "./projects/helpers.js";
import { sendEmail } from "../lib/email/index.js";

const users = userQueries(sql);

const inviteSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["admin", "editor", "viewer"]).default("editor"),
});

export interface ProjectInviteRow {
  id: string;
  project_id: string;
  email: string;
  role: string;
  token: string;
  invited_by: string | null;
  created_at: Date;
  expires_at: Date;
  accepted_at: Date | null;
}

type InviteWithProject = ProjectInviteRow & { project_name: string };
type InviteDetails = InviteWithProject & { inviter_name: string | null };
type AcceptOutcome =
  | { ok: true; projectId: string; projectName: string; role: string }
  | { ok: false; error: string; status: 403 | 404 | 410 };

async function inviterName(userId: string): Promise<string | null> {
  try {
    const user = await users.findById(userId);
    return user?.display_name ?? null;
  } catch {
    return null;
  }
}

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

function acceptUrl(token: string): string {
  return `${appUrl()}/invite/project?token=${encodeURIComponent(token)}`;
}

function inviteUrlFromRequest(c: { req: { header: (name: string) => string | undefined } }, token: string): string {
  const origin = c.req.header("origin");
  return origin ? `${origin.replace(/\/+$/, "")}/invite/project?token=${encodeURIComponent(token)}` : acceptUrl(token);
}

/** Only workspace members (at least "member") of the project's workspace may manage invites. */
async function requireInviteManager(c: { get: (key: "userId") => string; req: { param: (name: string) => string } }, projectId: string) {
  const access = await requireProjectAccess(c.get("userId"), projectId);
  if (!access) return { error: "Project not found", status: 404 as const };
  const role = await workspacesQ.getMemberRole(access.project.workspace_id, c.get("userId"));
  if (!role) return { error: "Only workspace members can invite collaborators", status: 403 as const };
  if (!isRoleAtLeast(role, "member")) return { error: "Viewers cannot invite collaborators", status: 403 as const };
  return { access };
}

async function addCollaborator(projectId: string, userId: string, role: string): Promise<boolean> {
  const [inserted] = await sql<{ id: string }[]>`
    INSERT INTO project_collaborators (project_id, user_id, role)
    VALUES (${projectId}, ${userId}, ${role})
    ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role
    RETURNING id
  `;
  return !!inserted;
}

async function sendInviteEmail(row: ProjectInviteRow, projectName: string, inviterName: string | null, url: string): Promise<void> {
  try {
    const safeName = projectName.replace(/[<>&]/g, "");
    await sendEmail({
      to: row.email,
      subject: `${inviterName ?? "A teammate"} invited you to collaborate on ${safeName} · Orbin`,
      text: `${inviterName ?? "A teammate"} invited you to collaborate as ${row.role} on the Orbin project "${projectName}".\n\nAccept the invitation: ${url}\n\nThis link expires on ${row.expires_at.toDateString()}.`,
      html: `<div style="font-family:Inter,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111">
        <h1 style="font-size:20px;margin:0 0 8px">You're invited to collaborate</h1>
        <p style="margin:0 0 16px;color:#444">${inviterName ?? "A teammate"} invited you as <strong>${row.role}</strong> on the Orbin project <strong>${safeName}</strong>.</p>
        <a href="${url}" style="display:inline-block;background:#1D4ED8;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">Accept invitation</a>
        <p style="margin:16px 0 0;color:#777;font-size:13px">This link expires on ${row.expires_at.toDateString()}. If you weren't expecting this invitation, you can ignore this email.</p>
      </div>`,
    });
  } catch {
    // Email delivery is best-effort; the invitation link is always returned.
  }
}

export const projectInviteManageRoutes = new Hono<AuthEnv>({ strict: false });
projectInviteManageRoutes.use("*", authMiddleware);

projectInviteManageRoutes.post("/:id/invites", async (c) => {
  const id = c.req.param("id");
  const userId = c.get("userId");
  const gate = await requireInviteManager(c, id);
  if ("error" in gate) return c.json({ error: gate.error }, gate.status);

  const body = await c.req.json().catch(() => null);
  const parsed = inviteSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Enter a valid email address", details: parsed.error.flatten() }, 400);
  const email = parsed.data.email.toLowerCase();
  const role = parsed.data.role;

  // Registered users are added immediately — no token round-trip needed.
  const target = await users.findByEmailForInvite(email);
  if (target) {
    const existingRole = await workspacesQ.getMemberRole(gate.access.project.workspace_id, target.id);
    if (existingRole) {
      return c.json({ error: "This user is already a member of the workspace and has access to this project" }, 409);
    }
    await addCollaborator(id, target.id, role);
    return c.json({ data: { mode: "added", email, role, displayName: target.display_name ?? null } });
  }

  const [existing] = await sql<ProjectInviteRow[]>`
    SELECT * FROM project_invites
    WHERE project_id = ${id}::uuid AND lower(email) = ${email} AND accepted_at IS NULL
  `;
  if (existing && existing.expires_at.getTime() > Date.now()) {
    const url = inviteUrlFromRequest(c, existing.token);
    void sendInviteEmail(existing, gate.access.project.name, await inviterName(userId), url);
    return c.json({ data: { mode: "invited", email, role: existing.role, inviteId: existing.id, acceptUrl: url, expiresAt: existing.expires_at.toISOString() } });
  }

  const token = randomBytes(24).toString("base64url");
  const [invite] = await sql<ProjectInviteRow[]>`
    INSERT INTO project_invites (project_id, email, role, token, invited_by)
    VALUES (${id}::uuid, ${email}, ${role}, ${token}, ${userId})
    RETURNING *
  `;
  const url = inviteUrlFromRequest(c, invite!.token);
  void sendInviteEmail(invite!, gate.access.project.name, await inviterName(userId), url);
  return c.json({ data: { mode: "invited", email, role, inviteId: invite!.id, acceptUrl: url, expiresAt: invite!.expires_at.toISOString() } }, 201);
});

projectInviteManageRoutes.get("/:id/invites", async (c) => {
  const id = c.req.param("id");
  const gate = await requireInviteManager(c, id);
  if ("error" in gate) return c.json({ error: gate.error }, gate.status);
  const rows = await sql<ProjectInviteRow[]>`
    SELECT * FROM project_invites
    WHERE project_id = ${id}::uuid AND accepted_at IS NULL AND expires_at > now()
    ORDER BY created_at DESC
  `;
  return c.json({ data: rows.map((row) => ({ id: row.id, email: row.email, role: row.role, createdAt: row.created_at.toISOString(), expiresAt: row.expires_at.toISOString() })) });
});

projectInviteManageRoutes.delete("/:id/invites/:inviteId", async (c) => {
  const id = c.req.param("id");
  const gate = await requireInviteManager(c, id);
  if ("error" in gate) return c.json({ error: gate.error }, gate.status);
  const inviteId = c.req.param("inviteId");
  if (!/^[0-9a-f-]{36}$/i.test(inviteId)) return c.json({ error: "Invalid invitation id" }, 400);
  const [removed] = await sql<{ id: string }[]>`
    DELETE FROM project_invites
    WHERE id = ${inviteId}::uuid AND project_id = ${id}::uuid AND accepted_at IS NULL
    RETURNING id
  `;
  if (!removed) return c.json({ error: "Invitation not found" }, 404);
  return c.json({ ok: true });
});

// ─── Public: inspect and accept ───────────────────────────────────────────

export const projectInvitePublicRoutes = new Hono<{ Variables: { userId: string; userEmail: string } }>({ strict: false });

projectInvitePublicRoutes.get("/:token", async (c) => {
  const token = c.req.param("token");
  if (!token || token.length > 128) return c.json({ error: "Invalid invitation" }, 400);
  const [row] = await sql<InviteDetails[]>`
    SELECT pi.*, p.name AS project_name, u.display_name AS inviter_name
    FROM project_invites pi
    JOIN projects p ON p.id = pi.project_id
    LEFT JOIN users u ON u.id = pi.invited_by
    WHERE pi.token = ${token}
  `;
  if (!row) return c.json({ error: "This invitation is invalid or has been revoked" }, 404);
  if (row.accepted_at) return c.json({ error: "This invitation has already been accepted" }, 410);
  if (row.expires_at.getTime() <= Date.now()) return c.json({ error: "This invitation has expired" }, 410);
  return c.json({
    data: {
      projectName: row.project_name,
      role: row.role,
      email: row.email,
      inviterName: row.inviter_name,
      expiresAt: row.expires_at.toISOString(),
    },
  });
});

projectInvitePublicRoutes.use("*", authMiddleware);
projectInvitePublicRoutes.post("/accept", async (c) => {
  const token = (await c.req.json().catch(() => ({})) as { token?: string }).token;
  if (!token || typeof token !== "string" || token.length > 128) {
    return c.json({ error: "Invitation token is required" }, 400);
  }
  const userId = c.get("userId");
  const email = (c.get("userEmail") ?? "").toLowerCase();
  if (!email) return c.json({ error: "Your account email could not be verified" }, 403);

  const outcome = await sql.begin(async (tx): Promise<AcceptOutcome> => {
    const txn = tx as unknown as typeof sql;
    const [row] = await txn<InviteWithProject[]>`
      SELECT pi.*, p.name AS project_name FROM project_invites pi
      JOIN projects p ON p.id = pi.project_id
      WHERE pi.token = ${token}
      FOR UPDATE OF pi
    `;
    if (!row) return { ok: false, error: "This invitation is invalid or has been revoked", status: 404 };
    if (row.accepted_at) return { ok: false, error: "This invitation has already been accepted", status: 410 };
    if (row.expires_at.getTime() <= Date.now()) return { ok: false, error: "This invitation has expired", status: 410 };
    if (row.email.toLowerCase() !== email) {
      return { ok: false, error: "This invitation was sent to a different email address. Sign in with the invited account.", status: 403 };
    }
    await txn`
      INSERT INTO project_collaborators (project_id, user_id, role)
      VALUES (${row.project_id}, ${userId}, ${row.role})
      ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role
    `;
    await txn`UPDATE project_invites SET accepted_at = now(), accepted_user_id = ${userId} WHERE id = ${row.id}`;
    return { ok: true, projectId: row.project_id, projectName: row.project_name, role: row.role };
  });
  if (!outcome.ok) return c.json({ error: outcome.error }, outcome.status);
  return c.json({
    data: { projectId: outcome.projectId, projectName: outcome.projectName, role: outcome.role },
  });
});
