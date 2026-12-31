import type { MiddlewareHandler } from "hono";
import { sql } from "../db/index.js";
import { getProjectPath } from "../ai/project-files.js";
import { startProcessApp, tcpProbe } from "./process-supervisor.js";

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

/** Caddy forwards only published process sites here. Resolve the upstream from
 * the live deployment record so request headers cannot select arbitrary ports. */
export const publishedProcessProxy: MiddlewareHandler = async (c, next) => {
  if (c.req.header("x-doable-published-proxy") !== "1") return next();
  const host = publishedHost(c.req.header("host"), process.env.ORBIN_DOMAIN);
  if (!host) return c.text("Published site not found", 404);
  const rows = await sql<{ project_id: string; listen_addr: string | null }[]>`
    SELECT r.project_id, r.listen_addr
    FROM deployments d
    JOIN project_runtime r ON r.project_id = d.project_id
    WHERE lower(rtrim(d.url, '/')) = ${"https://" + host}
      AND d.status = 'live' AND r.runtime_kind = 'process'
    ORDER BY d.created_at DESC LIMIT 1
  `;
  let projectId: string | undefined = rows[0]?.project_id;
  let port = publishedPort(rows[0]?.listen_addr ?? null);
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
