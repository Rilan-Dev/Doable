import { createMiddleware } from "hono/factory";
import type { AuthEnv } from "../../middleware/auth.js";
import { sql } from "../../db/index.js";
import { isProjectIdValid, isRoleAtLeast, projects, workspacesQ } from "../projects/helpers.js";

// Publishing changes a public resource. Link visibility alone never grants
// permission to publish, unpublish, or inspect deployment logs.
export const requireDeployAccess = createMiddleware<AuthEnv>(async (c, next) => {
  const projectId = c.req.param("projectId");
  if (!projectId || !isProjectIdValid(projectId)) return c.json({ error: "Project not found" }, 404);
  const project = await projects.findById(projectId);
  if (!project) return c.json({ error: "Project not found" }, 404);

  const userId = c.get("userId");
  const workspaceRole = await workspacesQ.getMemberRole(project.workspace_id, userId);
  const [other] = await sql<{ role: string | null; is_platform_admin: boolean }[]>`
    SELECT pc.role, u.is_platform_admin
    FROM users u
    LEFT JOIN project_collaborators pc
      ON pc.user_id = u.id AND pc.project_id = ${projectId}
    WHERE u.id = ${userId}
  `;
  const role = workspaceRole ?? (other?.is_platform_admin ? "owner" : other?.role);
  const requiredRole = c.req.method === "GET" || c.req.method === "HEAD" ? "viewer" : "member";
  if (!role || !isRoleAtLeast(role, requiredRole)) {
    return c.json({ error: "Project not found" }, 404);
  }
  await next();
});
