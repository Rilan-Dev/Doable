import type { Context, MiddlewareHandler } from "hono";
import { sql } from "../db/index.js";
import { getProjectPath } from "../ai/project-files.js";
import { startProcessApp, tcpProbe } from "./process-supervisor.js";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const HOP_HEADERS = [
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade",
];

const startingPublishedApps = new Map<string, Promise<void>>();

async function ensurePublishedProcess(projectId: string, port: number): Promise<void> {
  if (await tcpProbe("127.0.0.1", port, 800)) return;
  const existing = startingPublishedApps.get(projectId);
  if (existing) return existing;
  const start = (async () => {
    const pid = await startProcessApp({
      projectDir: getProjectPath(projectId), host: "127.0.0.1", port,
    });
    await sql`
      UPDATE project_runtime
      SET state = 'running', systemd_unit = ${"orbin-proc:" + projectId + ":" + pid},
          last_started_at = now(), updated_at = now()
      WHERE project_id = ${projectId}
    `;
  })();
  startingPublishedApps.set(projectId, start);
  try { await start; } finally { startingPublishedApps.delete(projectId); }
}

export function publishedHost(value: string | undefined, domain: string | undefined): string | null {
  if (!value || !domain) return null;
  const host = value.toLowerCase().replace(/:\d+$/, "");
  const suffix = "." + domain.toLowerCase().replace(/^\./, "");
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) ? host : null;
}

export function publishedPort(address: string | null): number | null {
  const match = /^127\.0\.0\.1:(\d+)$/.exec(address ?? "");
  const port = Number(match?.[1]);
  return port >= 30000 && port <= 39999 ? port : null;
}

// ─── Static custom-domain sites ────────────────────────────────────────────
// External custom domains (starcitytechnical.com — anything outside the
// platform zone) reach Caddy's `http://` catch-all, which proxies here with
// X-Doable-Published-Proxy. Process sites resolve to a port; static sites are
// served straight from SITES_DIR/<subdomain>/live with the same SPA fallback
// the platform-zone wildcard route uses (try_files → /index.html).

const SITES_DIR = process.env.SITES_DIR ?? "/data/sites";

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".pdf": "application/pdf",
  ".wasm": "application/wasm",
};

async function serveStaticSite(c: Context, subdomain: string): Promise<Response | null> {
  const requested = new URL(c.req.url).pathname;
  const root = path.resolve(SITES_DIR, subdomain, "live");
  // Resolve the candidate inside the site root; a traversal attempt falls back
  // to index.html like every other path does.
  const candidates = [path.resolve(root, `.${requested}`), path.join(root, "index.html")];
  for (const file of candidates) {
    if (!file.startsWith(root + path.sep) && file !== root) continue;
    try {
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) continue;
      const body = await readFile(file);
      const ext = path.extname(file).toLowerCase();
      return c.body(body, 200, {
        "Content-Type": STATIC_TYPES[ext] ?? "application/octet-stream",
        "X-Orbin-Origin": "1",
        "Cache-Control": ext === ".html" || file.endsWith("index.html")
          ? "no-cache"
          : "public, max-age=3600",
      });
    } catch {
      continue;
    }
  }
  return null;
}

/** A published process site leaves a marker file in its sites dir — the same
 * signal Caddy's wildcard route uses to decide between proxying here and
 * serving static files. */
async function isProcessSite(subdomain: string): Promise<boolean> {
  const live = path.join(SITES_DIR, subdomain, "live");
  for (const marker of [".orbin-process", ".doable-process"]) {
    if (await stat(path.join(live, marker)).then((s) => s.isFile()).catch(() => false)) {
      return true;
    }
  }
  return false;
}

/** Caddy forwards published sites here (platform-zone process hostnames from
 * the wildcard route, and every external custom domain via the `http://`
 * catch-all). Resolve the upstream from the live deployment/runtime records so
 * request headers cannot select arbitrary ports. */
export const publishedProcessProxy: MiddlewareHandler = async (c, next) => {
  if (c.req.header("x-doable-published-proxy") !== "1") return next();
  const platformHost = publishedHost(c.req.header("host"), process.env.ORBIN_DOMAIN);
  let host: string;
  let projectId: string | undefined;
  let port: number | null;

  if (platformHost) {
    host = platformHost;
    const rows = await sql<{ project_id: string; listen_addr: string | null }[]>`
    SELECT r.project_id, r.listen_addr
    FROM deployments d
    JOIN project_runtime r ON r.project_id = d.project_id
    WHERE lower(rtrim(d.url, '/')) = ${"https://" + host}
      AND d.status = 'live' AND r.runtime_kind = 'process'
    ORDER BY d.created_at DESC LIMIT 1
  `;
  projectId = rows[0]?.project_id;
  port = publishedPort(rows[0]?.listen_addr ?? null);
  if (!port) {
    // Custom-domain fallback: an active custom domain maps this hostname to
    // the project even though no deployment row carries that exact URL.
    const [cd] = await sql<{ project_id: string; listen_addr: string | null }[]>`
      SELECT r.project_id, r.listen_addr
      FROM custom_domains cd
      JOIN project_runtime r ON r.project_id = cd.project_id
      WHERE lower(cd.domain) = ${host} AND cd.status = 'active' AND r.runtime_kind = 'process'
      ORDER BY cd.created_at DESC LIMIT 1
    `;
    port = publishedPort(cd?.listen_addr ?? null);
    projectId = cd?.project_id;
  }
  if (!port) return c.text("Published site unavailable", 503);

  } else {
    // ── External custom domain (outside the platform zone) ──
    // These arrive via Caddy's `http://` catch-all. Pending domains must serve
    // too — verification probes the domain and only turns the row active once
    // the site answers, so gating on 'active' would deadlock the Verify button.
    const requestedHost = (c.req.header("host") ?? "").toLowerCase().replace(/:\d+$/, "");
    if (!/^[a-z0-9.-]+$/.test(requestedHost) || !requestedHost.includes(".")) {
      return c.text("Published site not found", 404);
    }
    const [cd] = await sql<{ subdomain: string | null; project_id: string | null; listen_addr: string | null }[]>`
      SELECT p.subdomain, r.project_id, r.listen_addr
      FROM custom_domains cd
      JOIN projects p ON p.id = cd.project_id
      LEFT JOIN project_runtime r ON r.project_id = cd.project_id
      WHERE lower(cd.domain) = ${requestedHost}
        AND cd.status IN ('pending', 'verifying', 'ssl_pending', 'active')
      ORDER BY cd.created_at DESC LIMIT 1
    `;
    if (!cd?.subdomain) return c.text("Published site not found", 404);
    host = requestedHost;
    if (!(await isProcessSite(cd.subdomain))) {
      // Static deployment — serve the built files directly with the same SPA
      // fallback the platform-zone wildcard route uses.
      const served = await serveStaticSite(c, cd.subdomain);
      if (served) return served;
      return c.text("Published site not found", 404);
    }
    // Process deployment — resolve the supervised port like the platform flow.
    projectId = cd.project_id ?? undefined;
    port = publishedPort(cd.listen_addr ?? null);
    if (!port) return c.text("Published site unavailable", 503);
  }
  try {
    await ensurePublishedProcess(projectId!, port);
  } catch (err) {
    console.warn("[published-process] Unable to start site:", err instanceof Error ? err.message : err);
    return c.text("Published site unavailable", 503);
  }
  const source = new URL(c.req.url);
  const headers = new Headers(c.req.raw.headers);
  for (const name of (headers.get("connection") ?? "").split(",")) {
    if (name.trim()) headers.delete(name.trim());
  }
  for (const name of HOP_HEADERS) headers.delete(name);
  headers.delete("x-doable-published-proxy");
  headers.set("host", host);
  headers.set("x-forwarded-host", host);
  headers.set("x-forwarded-proto", "https");
  headers.set("accept-encoding", "identity");
  const method = c.req.method;
  const body = method === "GET" || method === "HEAD" ? undefined : c.req.raw.body;
  try {
    const upstream = await fetch("http://127.0.0.1:" + port + source.pathname + source.search, {
      method, headers, body, redirect: "manual",
      ...(body ? { duplex: "half" as const } : {}),
    });
    const responseHeaders = new Headers(upstream.headers);
    for (const name of (responseHeaders.get("connection") ?? "").split(",")) {
      if (name.trim()) responseHeaders.delete(name.trim());
    }
    for (const name of HOP_HEADERS) responseHeaders.delete(name);
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return c.text("Published site unavailable", 503);
  }
};
