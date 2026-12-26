import { getEffectiveCfApiToken } from "../lib/cloudflare-token.js";

type IngressRule = { hostname?: string; path?: string; service: string; [key: string]: unknown };

export function insertPublishIngress(rules: IngressRule[], hostname: string, origin: string): boolean {
  const existing = rules.find((rule) => rule.hostname === hostname && !rule.path);
  if (existing) {
    if (existing.service !== origin) throw new Error("Published hostname already has a different tunnel origin");
    return false;
  }
  const wildcard = rules.findIndex((rule) => rule.hostname?.startsWith("*.") && hostname.endsWith(rule.hostname.slice(1)));
  const fallback = rules.findIndex((rule) => !rule.hostname && !rule.path);
  const index = wildcard >= 0 ? wildcard : fallback >= 0 ? fallback : rules.length;
  rules.splice(index, 0, { hostname, service: origin });
  return true;
}

let pending: Promise<void> = Promise.resolve();

/** Opt-in for remotely managed tunnels whose cloudflared can reach the
 * configured Caddy origin. Preserve all other ingress rules and settings. */
export function ensurePublishIngress(hostname: string): Promise<void> {
  const origin = process.env.CLOUDFLARED_PUBLISH_ORIGIN;
  if (!origin || !process.env.CLOUDFLARED_TUNNEL_ID) return Promise.resolve();
  const operation = pending.then(async () => {
    const parsed = new URL(origin);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password ||
        parsed.pathname !== "/" || parsed.search || parsed.hash) throw new Error("Invalid publish tunnel origin");
    const domain = process.env.DOABLE_DOMAIN?.toLowerCase();
    if (!domain || !hostname.toLowerCase().endsWith("." + domain) ||
        !/^[a-z0-9][a-z0-9-]*$/.test(hostname.slice(0, -(domain.length + 1)))) {
      throw new Error("Invalid published tunnel hostname");
    }
    const token = await getEffectiveCfApiToken();
    const zoneId = process.env.CF_ZONE_ID;
    if (!token || !zoneId) throw new Error("Cloudflare credentials required for publish ingress");
    const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
    const base = "https://api.cloudflare.com/client/v4";
    const request = (url: string, init: RequestInit = {}) => fetch(url, {
      ...init, headers, signal: AbortSignal.timeout(15000),
    });
    const zone: any = await (await request(base + "/zones/" + zoneId)).json();
    if (!zone.success || !zone.result?.account?.id) throw new Error("Cannot resolve Cloudflare account");
    const url = base + "/accounts/" + zone.result.account.id + "/cfd_tunnel/" +
      process.env.CLOUDFLARED_TUNNEL_ID + "/configurations";
    const response = await request(url);
    const data: any = await response.json();
    if (!response.ok || !data.success || !Array.isArray(data.result?.config?.ingress)) {
      throw new Error("Cannot read Cloudflare tunnel ingress (" + response.status + ")");
    }
    const config = data.result.config;
    if (!insertPublishIngress(config.ingress, hostname.toLowerCase(), origin)) return;
    const update = await request(url, { method: "PUT", body: JSON.stringify({ config }) });
    const result: any = await update.json();
    if (!update.ok || !result.success) throw new Error("Cannot update Cloudflare tunnel ingress (" + update.status + ")");
  });
  pending = operation.catch(() => {});
  return operation;
}
