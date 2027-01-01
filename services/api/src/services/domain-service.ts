/**
 * Domain service — orchestrates custom domain lifecycle.
 *
 * Flow (user-managed Cloudflare DNS):
 * 1. User adds domain → save to DB (status: pending)
 * 2. We show user: "Add CNAME pointing to {tunnel}.cfargotunnel.com in your Cloudflare DNS"
 * 3. User adds proxied CNAME on their own Cloudflare account
 * 4. User clicks Verify → we do DNS lookup → if resolves → active
 * 5. When active → update Caddy config → domain is live
 * 6. Remove → delete from DB → refresh Caddy
 *
 * No Cloudflare API calls needed. Users manage their own DNS.
 */
import { sql } from "../db/index.js";
import { customDomainQueries } from "@orbin/db/queries/custom-domains";
import { projectQueries } from "@orbin/db/queries/projects";
import { getCustomDomainTarget, verifyDomainDns } from "../lib/cloudflare-domains.js";
import { applyCaddyConfig } from "./caddy-domains.js";
import type { CustomDomainRow } from "@orbin/db/types";
import { lstat, rm, symlink } from "node:fs/promises";
import path from "node:path";

const domains = customDomainQueries(sql);
const projects = projectQueries(sql);

const SITES_DIR = process.env.SITES_DIR ?? "/data/sites";

/** Label of a custom domain when it sits inside the platform's own zone
 *  (demo.ostechnologies.in when ORBIN_DOMAIN=ostechnologies.in → "demo"),
 *  or null for external domains. */
export function sameZoneLabel(domain: string): string | null {
  const zone = (process.env.ORBIN_DOMAIN ?? "").replace(/^\./, "").toLowerCase();
  if (!zone) return null;
  const suffix = "." + zone;
  const d = domain.toLowerCase();
  if (!d.endsWith(suffix)) return null;
  const label = d.slice(0, -suffix.length);
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) ? label : null;
}

/** Point <SITES_DIR>/<label> at the project's site directory so the wildcard
 *  Caddy route (http://*.ORBIN_DOMAIN → /srv/sites/<label>/live) serves the
 *  custom hostname without any Caddyfile change. Never overwrites a real
 *  directory — that would be another project's subdomain. */
async function ensureSameZoneAlias(domain: string, subdomain: string): Promise<void> {
  const label = sameZoneLabel(domain);
  if (!label) return;
  const aliasDir = path.join(SITES_DIR, label);
  try {
    const st = await lstat(aliasDir).catch(() => null);
    if (st && !st.isSymbolicLink()) {
      console.warn(
        `[domain-service] "${label}" already exists as a real site directory — ` +
          `not aliasing custom domain ${domain} onto it`,
      );
      return;
    }
    await rm(aliasDir, { force: true, recursive: true });
    await symlink(subdomain, aliasDir);
    console.log(`[domain-service] Aliased ${domain} → ${subdomain} in ${SITES_DIR}`);
  } catch (err) {
    console.warn(`[domain-service] Failed to alias ${domain}:`, err instanceof Error ? err.message : err);
  }
}

/** Remove the same-zone alias created by ensureSameZoneAlias. */
async function removeSameZoneAlias(domain: string): Promise<void> {
  const label = sameZoneLabel(domain);
  if (!label) return;
  const aliasDir = path.join(SITES_DIR, label);
  try {
    const st = await lstat(aliasDir).catch(() => null);
    if (st?.isSymbolicLink()) {
      await rm(aliasDir, { force: true });
      console.log(`[domain-service] Removed alias ${label} for ${domain}`);
    }
  } catch (err) {
    console.warn(`[domain-service] Failed to remove alias for ${domain}:`, err instanceof Error ? err.message : err);
  }
}

/** Validate domain format */
export function isValidDomain(domain: string): boolean {
  return /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(domain) &&
    domain.length <= 253 &&
    !domain.includes("..") &&
    !domain.endsWith("orbin.example");
}

/** Add a custom domain to a project */
export async function addDomain(opts: {
  projectId: string;
  domain: string;
  userId: string;
}): Promise<CustomDomainRow> {
  const { projectId, domain: rawDomain, userId } = opts;
  const domain = rawDomain.toLowerCase().trim();

  if (!isValidDomain(domain)) {
    throw new DomainError("Invalid domain format. Use a valid domain like app.example.com", 400);
  }

  const project = await projects.findById(projectId);
  if (!project) {
    throw new DomainError("Project not found", 404);
  }

  if (!project.subdomain) {
    throw new DomainError("Project must be published at least once before adding a custom domain", 400);
  }

  const existing = await domains.findByDomain(domain);
  if (existing) {
    throw new DomainError("This domain is already in use by another project", 409);
  }

  let cnameTarget: string;
  try {
    const target = getCustomDomainTarget();
    cnameTarget = target.cnameTarget;
    if (!cnameTarget) {
      // Public install without a public hostname: only the A/AAAA method
      // works — store the platform domain as the record's reference target.
      cnameTarget = (process.env.ORBIN_DOMAIN ?? "").trim();
      if (!cnameTarget) throw new Error("no CNAME target available");
    }
  } catch {
    // Neither topology configured — previously this escaped as a raw 500
    // ("Internal server error"). Tell the user/admin what to configure
    // instead of failing opaquely.
    throw new DomainError(
      "Custom domains are not configured on this deployment yet. " +
        "The administrator must set CLOUDFLARED_TUNNEL_ID (tunnel installs) or " +
        "ORBIN_PUBLIC_IPV4 (public-IP installs) in the API server environment " +
        "and restart it.",
      503,
    );
  }

  const row = await domains.create({
    projectId,
    domain,
    cnameTarget,
    createdBy: userId,
  });

  return row;
}

/** Remove a custom domain */
export async function removeDomain(domainId: string): Promise<void> {
  const domainRow = await domains.findById(domainId);
  if (!domainRow) {
    throw new DomainError("Domain not found", 404);
  }

  await domains.updateStatus(domainId, { status: "removing" });
  await domains.deleteById(domainId);
  await removeSameZoneAlias(domainRow.domain);
  await refreshCaddyConfig();
}

/** Check verification status for a specific domain via DNS lookup */
export async function checkDomainStatus(domainId: string): Promise<CustomDomainRow> {
  const domainRow = await domains.findById(domainId);
  if (!domainRow) {
    throw new DomainError("Domain not found", 404);
  }

  if (domainRow.status === "active") {
    return domainRow;
  }

  const result = await verifyDomainDns(domainRow.domain, { sameZone: sameZoneLabel(domainRow.domain) !== null });

  if (result.verified) {
    await domains.updateStatus(domainId, {
      status: "active",
      sslStatus: "active",
      verificationErrors: null,
      lastCheckedAt: new Date(),
    });

    // Same-zone domains are served by the existing wildcard Caddy route via a
    // sites-dir alias; only external domains need a Caddy config change.
    const project = await projects.findById(domainRow.project_id);
    if (project?.subdomain) {
      await ensureSameZoneAlias(domainRow.domain, project.subdomain);
    }
    await refreshCaddyConfig();

    return (await domains.findById(domainId))!;
  }

  // Not yet verified. Problems the user must fix (wrong target, domain in a
  // different Cloudflare account, traffic going to another server) are marked
  // `failed` so the UI surfaces the reason instead of "Waiting for DNS".
  const needsUserAction = result.reason === "tunnel_not_routing" || result.reason === "not_cloudflare" ||
    result.reason === "other_origin" || result.reason === "tunnel_down";
  await domains.updateStatus(domainId, {
    ...(needsUserAction ? { status: "failed" as const } : {}),
    verificationErrors: result.error ?? null,
    lastCheckedAt: new Date(),
  });

  return (await domains.findById(domainId))!;
}

/** Background job: poll all pending domains */
export async function pollPendingDomains(): Promise<void> {
  const pending = await domains.listPending();
  if (pending.length === 0) return;

  console.log(`[domain-service] Polling ${pending.length} pending domain(s)`);

  for (const row of pending) {
    try {
      await checkDomainStatus(row.id);
    } catch (err) {
      console.warn(`[domain-service] Failed to poll ${row.domain}:`, err);
    }
  }
}

/** Rebuild Caddy config from all active custom domains. Same-zone domains are
 *  served by the wildcard route + sites-dir alias and never need Caddy edits;
 *  only external domains reach applyCaddyConfig. */
async function refreshCaddyConfig(): Promise<void> {
  const allActive = await sql<Array<{ domain: string; subdomain: string }>>`
    SELECT cd.domain, p.subdomain
    FROM custom_domains cd
    JOIN projects p ON p.id = cd.project_id
    WHERE cd.status = 'active'
      AND p.subdomain IS NOT NULL
    ORDER BY cd.created_at
  `;

  const external = allActive.filter((r) => !sameZoneLabel(r.domain));
  if (external.length === 0) return;

  await applyCaddyConfig(
    external.map((r) => ({ domain: r.domain, subdomain: r.subdomain }))
  );
}

/** Custom error class for domain operations */
export class DomainError extends Error {
  constructor(
    message: string,
    public statusCode: number
  ) {
    super(message);
    this.name = "DomainError";
  }
}
