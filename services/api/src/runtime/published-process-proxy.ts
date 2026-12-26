import type { MiddlewareHandler } from "hono";
import { sql } from "../db/index.js";

const HOP_HEADERS = [
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade",
];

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
  const host = publishedHost(c.req.header("host"), process.env.DOABLE_DOMAIN);
  if (!host) return c.text("Published site not found", 404);
  const rows = await sql<{ listen_addr: string | null }[]>`
    SELECT r.listen_addr
    FROM deployments d
    JOIN project_runtime r ON r.project_id = d.project_id
    WHERE lower(rtrim(d.url, '/')) = ${"https://" + host}
      AND d.status = 'live' AND r.runtime_kind = 'process' AND r.state = 'running'
    ORDER BY d.created_at DESC LIMIT 1
  `;
  const port = publishedPort(rows[0]?.listen_addr ?? null);
  if (!port) return c.text("Published site unavailable", 503);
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
