import { Hono } from "hono";
import { sql } from "../db/index.js";
import { userQueries } from "@orbin/db";
import { optionalAuthMiddleware } from "../middleware/auth.js";
import { orgModeEnabled } from "../lib/org-mode.js";

const users = userQueries(sql);

/**
 * Public runtime configuration for the web app. Nothing secret.
 * With an optional Bearer token it also reports whether this viewer may
 * create projects (false for plain members on single-organization installs).
 */
export const configRoutes = new Hono<{ Variables: { userId?: string } }>({ strict: false });

configRoutes.get("/", optionalAuthMiddleware, async (c) => {
  const rawUserId = c.get("userId");
  const userId = rawUserId && rawUserId !== "anonymous" ? rawUserId : null;
  let viewerCanCreateProjects = true;
  if (orgModeEnabled() && userId) {
    const user = await users.findById(userId);
    if (!user?.is_platform_admin) {
      const rows = await sql<{ ok: number }[]>`
        SELECT 1 AS ok FROM workspace_members
        WHERE user_id = ${userId} AND role IN ('owner', 'admin')
        LIMIT 1
      `;
      viewerCanCreateProjects = rows.length > 0;
    }
  }
  return c.json({ data: { orgMode: orgModeEnabled(), viewerCanCreateProjects } });
});
