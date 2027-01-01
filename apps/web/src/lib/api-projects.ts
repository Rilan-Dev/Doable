import { apiFetch } from "./api-core";

// ─── Project Types (frontend) ─────────────────────────────

export interface ApiProject {
  id: string;
  workspace_id: string;
  name: string;
  slug: string;
  /** Stable publish subdomain assigned on first deploy (e.g. "menu-20261227-u7hty").
   *  Unlike `slug` it never changes when the project is renamed, so URLs built
   *  from it keep working. Falls back to `slug` for never-published projects. */
  subdomain?: string | null;
  description: string | null;
  status: string;
  visibility: string;
  github_repo_url: string | null;
  published_url: string | null;
  thumbnail_url: string | null;
  template_id: string | null;
  folder_id: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  starred: boolean;
  /** Viewer's effective workspace/collaborator role ("owner" | "admin" | "member" | "viewer" …).
   *  Used to tailor org-mode-restricted actions in the editor. */
  accessor_role?: string;
  /** True when the project comes from another workspace via an invitation or share. */
  sharedWithMe?: boolean;
}

// ─── Project invitations (share by email with people who may not have an account) ──

export type ProjectInviteRole = "admin" | "editor" | "viewer";

export interface ApiProjectInvite {
  id: string;
  email: string;
  role: ProjectInviteRole;
  createdAt: string;
  expiresAt: string;
}

export interface ApiProjectInviteResult {
  mode: "added" | "invited";
  email: string;
  role: ProjectInviteRole;
  /** Only for mode === "invited": link the invitee opens to accept. */
  acceptUrl?: string;
  inviteId?: string;
  expiresAt?: string;
  displayName?: string | null;
}

export async function apiInviteToProject(
  projectId: string,
  data: { email: string; role?: ProjectInviteRole }
): Promise<{ data: ApiProjectInviteResult }> {
  return apiFetch(`/projects/${projectId}/invites`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function apiListProjectInvites(projectId: string): Promise<{ data: ApiProjectInvite[] }> {
  return apiFetch(`/projects/${projectId}/invites`);
}

export async function apiRevokeProjectInvite(projectId: string, inviteId: string): Promise<{ ok: true }> {
  return apiFetch(`/projects/${projectId}/invites/${inviteId}`, {
    method: "DELETE",
  });
}

// ─── Share-link password, public remixing, ownership transfer ──

export async function apiGetShareInfo(projectId: string): Promise<{
  data: { passwordRequired: boolean; remixEnabled: boolean };
}> {
  return apiFetch(`/sharing/${projectId}/share-info`);
}

/** Join a link-shared project. Sends the share password when the project requires one. */
export async function apiJoinSharedProject(projectId: string, password?: string): Promise<{ data: { granted: boolean } }> {
  return apiFetch(`/sharing/${projectId}/share-access`, {
    method: "POST",
    body: JSON.stringify({ password: password ?? "" }),
  });
}

export async function apiSetSharePassword(projectId: string, password: string | null): Promise<{ data: { passwordRequired: boolean } }> {
  return apiFetch(`/sharing/${projectId}/share-password`, {
    method: "PUT",
    body: JSON.stringify({ password }),
  });
}

export async function apiSetRemixEnabled(projectId: string, enabled: boolean): Promise<{ data: { remixEnabled: boolean } }> {
  return apiFetch(`/sharing/${projectId}/remix-settings`, {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });
}

export async function apiTransferOwnership(projectId: string, email: string): Promise<{
  data: { projectId: string; ownerId: string; ownerEmail: string };
}> {
  return apiFetch(`/sharing/${projectId}/transfer`, {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function apiGetProjectInvite(token: string): Promise<{
  data: { projectName: string; role: ProjectInviteRole; email: string; inviterName: string | null; expiresAt: string };
}> {
  return apiFetch(`/invites/project/${encodeURIComponent(token)}`);
}

export async function apiAcceptProjectInvite(token: string): Promise<{
  data: { projectId: string; projectName: string; role: ProjectInviteRole };
}> {
  return apiFetch(`/invites/project/accept`, {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

// ─── Project API Methods ──────────────────────────────────

export async function apiListProjects(opts?: {
  workspaceId?: string;
  search?: string;
  status?: string;
  folderId?: string;
  page?: number;
  pageSize?: number;
  /** Also include projects other people shared with the current user (unfiltered first page). */
  includeShared?: boolean;
}): Promise<{ data: ApiProject[]; pagination: { total: number; page: number; pageSize: number; totalPages: number } }> {
  const params = new URLSearchParams();
  if (opts?.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts?.includeShared) params.set("includeShared", "true");
  if (opts?.search) params.set("search", opts.search);
  if (opts?.status) params.set("status", opts.status);
  if (opts?.folderId) params.set("folderId", opts.folderId);
  if (opts?.page) params.set("page", String(opts.page));
  if (opts?.pageSize) params.set("pageSize", String(opts.pageSize));
  const qs = params.toString();
  return apiFetch(`/projects${qs ? `?${qs}` : ""}`);
}

export async function apiListSharedProjects(opts?: {
  page?: number;
  pageSize?: number;
}): Promise<{ data: ApiProject[]; pagination: { total: number; page: number; pageSize: number; totalPages: number } }> {
  const params = new URLSearchParams();
  if (opts?.page) params.set("page", String(opts.page));
  if (opts?.pageSize) params.set("pageSize", String(opts.pageSize));
  const qs = params.toString();
  return apiFetch(`/projects/shared${qs ? `?${qs}` : ""}`);
}

export async function apiGetShareStats(projectId: string): Promise<{
  data: {
    uniqueVisitors: number;
    totalVisits: number;
    visitors: Array<{
      user_id: string;
      display_name: string | null;
      email: string;
      visit_count: number;
      first_visited_at: string;
      last_visited_at: string;
    }>;
  };
}> {
  return apiFetch(`/projects/${projectId}/share-stats`);
}

export interface ApiInstanceMetrics {
  state: "running" | "stopped" | "failed" | "unknown";
  uptimeMs: number | null;
  memoryBytes: number | null;
  cpuPct: number | null;
  source: "cgroup" | "ps" | "none";
}

export interface ApiWorkspaceInstance extends ApiInstanceMetrics {
  projectId: string;
  projectName: string;
  projectSlug: string;
  dbState: string;
  failCount: number;
  lastActiveAt: string | null;
}

export async function apiGetRuntimeMetrics(projectId: string): Promise<{ data: ApiInstanceMetrics }> {
  return apiFetch(`/projects/${projectId}/runtime/metrics`);
}

export async function apiListWorkspaceInstances(workspaceId: string): Promise<{ data: ApiWorkspaceInstance[] }> {
  return apiFetch(`/workspaces/${workspaceId}/runtime/instances`);
}

export async function apiCreateProject(data: {
  name: string;
  slug?: string;
  description?: string;
  workspaceId?: string;
  prompt?: string;
  templateId?: string;
  frameworkId?: string;
  folderId?: string;
}): Promise<{ data: ApiProject }> {
  return apiFetch("/projects", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function apiGetProject(id: string): Promise<{ data: ApiProject }> {
  return apiFetch(`/projects/${id}`);
}

export async function apiUpdateProject(
  id: string,
  data: {
    name?: string;
    description?: string;
    status?: string;
    visibility?: string;
    folderId?: string | null;
  }
): Promise<{ data: ApiProject }> {
  return apiFetch(`/projects/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function apiDeleteProject(id: string): Promise<{ data: { id: string; deleted: boolean } }> {
  return apiFetch(`/projects/${id}`, {
    method: "DELETE",
  });
}

export async function apiRemixSharedProject(id: string): Promise<{ data: ApiProject & { sourceProjectId: string; filesCopied: number; assetsCopied: number } }> {
  return apiFetch(`/projects/${id}/remix`, {
    method: "POST",
  });
}

export async function apiDuplicateProject(id: string): Promise<{ data: ApiProject }> {
  return apiFetch(`/projects/${id}/duplicate`, {
    method: "POST",
  });
}

export async function apiToggleStarProject(id: string): Promise<{ data: { projectId: string; starred: boolean } }> {
  return apiFetch(`/projects/${id}/star`, {
    method: "POST",
  });
}

export async function apiListStarredProjects(): Promise<{ data: ApiProject[] }> {
  return apiFetch("/projects/starred");
}

export async function apiListRecentlyViewed(opts?: {
  workspaceId?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ data: ApiProject[]; pagination: { total: number; page: number; pageSize: number; totalPages: number } }> {
  const params = new URLSearchParams();
  if (opts?.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts?.page) params.set("page", String(opts.page));
  if (opts?.pageSize) params.set("pageSize", String(opts.pageSize));
  const qs = params.toString();
  return apiFetch(`/projects/recently-viewed${qs ? `?${qs}` : ""}`);
}

export async function apiRecordProjectView(id: string): Promise<void> {
  await apiFetch(`/projects/${id}/view`, { method: "POST" });
}

// ─── Collaborator Types & Methods ──────────────────────────

export interface ApiCollaborator {
  user_id: string;
  role: string;
  added_at: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
}

export async function apiListCollaborators(id: string): Promise<{ data: ApiCollaborator[] }> {
  return apiFetch(`/projects/${id}/collaborators`);
}

export async function apiRemoveCollaborator(projectId: string, userId: string): Promise<{ data: { removed: boolean } }> {
  return apiFetch(`/projects/${projectId}/collaborators/${userId}`, {
    method: "DELETE",
  });
}
