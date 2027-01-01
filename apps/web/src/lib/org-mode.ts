import { API_URL } from "./api-core";

/**
 * Single-organization premise mode (see the api's lib/org-mode.ts).
 * When active, members cannot create projects and cannot download,
 * duplicate, remix or push projects out — the api enforces all of it;
 * these client flags only tailor the UI.
 */

export interface OrgModePermissions {
  orgMode: boolean;
  /** False on org-mode installs for plain members (and anonymous viewers). */
  canCreateProjects: boolean;
}

const FALLBACK: OrgModePermissions = { orgMode: false, canCreateProjects: true };

let cached: OrgModePermissions | null = null;
let pending: Promise<OrgModePermissions> | null = null;

function authHeader(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const token = localStorage.getItem("orbin_access_token") ?? localStorage.getItem("access_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function orgModeActive(): boolean {
  return cached?.orgMode === true;
}

/** Fetch (once per page load) and cache the install's org-mode permissions. */
export async function fetchOrgMode(): Promise<boolean> {
  const perms = await fetchOrgModePermissions();
  return perms.orgMode;
}

export async function fetchOrgModePermissions(): Promise<OrgModePermissions> {
  if (cached) return cached;
  if (pending) return pending;
  pending = (async () => {
    let result = FALLBACK;
    try {
      const res = await fetch(`${API_URL}/config`, { cache: "no-store", headers: authHeader() });
      if (res.ok) {
        const data = (await res.json()) as { data?: { orgMode?: boolean; viewerCanCreateProjects?: boolean } };
        result = {
          orgMode: data.data?.orgMode === true,
          canCreateProjects: data.data?.viewerCanCreateProjects !== false,
        };
      }
    } catch {
      // Unreachable api or old deployment: assume regular SaaS behaviour.
      result = FALLBACK;
    } finally {
      pending = null;
    }
    cached = result;
    return result;
  })();
  return pending;
}
