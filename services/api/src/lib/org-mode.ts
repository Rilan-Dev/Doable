/**
 * Single-organization premise mode (self-hosted org instances).
 *
 * When ORBIN_ORG_MODE=1 the install behaves as a shared team platform
 * instead of a personal SaaS:
 *   - projects and workspaces can only be created by workspace admins /
 *     platform admins (members cannot spin up personal projects)
 *   - members cannot take projects out: duplicate, remix, download ZIP and
 *     GitHub push/connect are limited to workspace owner/admin.
 * All projects stay visible to every workspace member (existing RLS).
 */

import { hasProjectAccess } from "../middleware/project-access.js";

export function orgModeEnabled(): boolean {
  return process.env.ORBIN_ORG_MODE === "1";
}

/**
 * May this user export/take out the given project? Outside org mode the
 * answer is always yes (regular per-route role checks still apply). In org
 * mode only workspace owners/admins may duplicate, remix, download or push.
 */
export async function orgExportAllowed(userId: string, projectId: string): Promise<boolean> {
  if (!orgModeEnabled()) return true;
  const access = await hasProjectAccess(userId, projectId);
  const role = access?.role === "workspace" ? access.detail : null;
  return role === "owner" || role === "admin";
}
