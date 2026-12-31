/**
 * Apex domain that published projects are served from.
 *
 * Self-hosted installs set ORBIN_DOMAIN; docker-compose forwards it as
 * NEXT_PUBLIC_PUBLISH_DOMAIN, and the web entrypoint swaps the build-time
 * placeholder for the real value (same mechanism as NEXT_PUBLIC_API_URL).
 * The hosted product leaves it unset and keeps the orbin.example default.
 *
 * The `__ORBIN_` guard matters: when the placeholder has NOT been
 * substituted (bare `next dev`, or a bundle served before the entrypoint
 * ran) we must not render the raw token to the user.
 */
const RAW = process.env.NEXT_PUBLIC_PUBLISH_DOMAIN;

export const PUBLISH_DOMAIN =
  RAW && RAW.trim() && !RAW.startsWith("__ORBIN_") ? RAW.trim() : "orbin.example";

/** Hostname a project's production deploy is served from. */
export function projectHostname(slug: string): string {
  return `${slug}.${PUBLISH_DOMAIN}`;
}

/** Hostname a project's preview deploy is served from. */
export function previewHostname(slug: string): string {
  return `preview-${slug}.${PUBLISH_DOMAIN}`;
}

/**
 * Hostname a project is actually served from. Once a project has been
 * published, `published_url` is the source of truth (the server may prefix the
 * subdomain, e.g. doablemenu-abc123.example.com); before the first publish the
 * subdomain / slug is used.
 */
export function projectPublishedHostname(project: { slug: string; subdomain?: string | null; published_url?: string | null }): string {
  const raw = (project.published_url ?? "").trim();
  if (raw) {
    try {
      const host = new URL(raw.includes("://") ? raw : `https://${raw}`).hostname;
      if (host) return host;
    } catch { /* fall through */ }
  }
  return projectHostname(project.subdomain ?? project.slug);
}
