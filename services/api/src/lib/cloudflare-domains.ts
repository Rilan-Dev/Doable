/**
 * Verification for custom domains.
 *
 * Orbin is reached through a Cloudflare Tunnel, so a custom domain works when
 * three things line up:
 *   1. DNS: the hostname resolves (a proxied CNAME to <tunnel>.cfargotunnel.com
 *      shows up as Cloudflare edge IPs, not as the CNAME itself);
 *   2. those IPs belong to Cloudflare (otherwise the record points elsewhere);
 *   3. Cloudflare actually routes the hostname to this tunnel — the only
 *      reliable proof is an HTTPS request that reaches our origin instead of
 *      a Cloudflare error page (530 / error 10xx).
 *
 * No Cloudflare API is needed — the user manages their own DNS.
 */
import { resolve4, resolve6 } from "node:dns/promises";

export type DomainCheckReason =
  | "ok"
  | "dns_missing"        // nothing resolves yet
  | "not_cloudflare"     // resolves, but not to Cloudflare
  | "tunnel_not_routing" // Cloudflare answers, but not through our tunnel (1033)
  | "tunnel_down"        // tunnel known but offline (1016)
  | "ssl_pending"        // edge TLS not ready (525/526) — usually transient
  | "other_origin"       // Cloudflare answers from a different server, not Orbin
  | "probe_failed";      // could not complete the HTTPS check

/** Header our origin adds to every custom-domain response (Caddy catch-all site). */
export const ORBIN_ORIGIN_MARKER = "x-orbin-origin";

export interface DomainCheck {
  verified: boolean;
  reason: DomainCheckReason;
  addresses?: string[];
  httpStatus?: number;
  /** Actionable, user-facing explanation (stored in verification_errors). */
  error?: string;
}

/**
 * Get the tunnel CNAME target that users should point their domain to.
 *
 * CLOUDFLARED_TUNNEL_ID is the canonical name (matches the compose wiring and
 * cloudflared's own naming); CLOUDFLARE_TUNNEL_ID is kept as a fallback so
 * older deployments keep working.
 */
export function getTunnelCnameTarget(): string {
  const tunnelId = process.env.CLOUDFLARED_TUNNEL_ID ?? process.env.CLOUDFLARE_TUNNEL_ID;
  if (!tunnelId) {
    throw new Error("CLOUDFLARED_TUNNEL_ID is required for custom domains");
  }
  return `${tunnelId}.cfargotunnel.com`;
}

export interface CustomDomainTarget {
  kind: "tunnel" | "origin";
  /** What a custom domain's CNAME should point at:
   *  - tunnel installs → `<uuid>.cfargotunnel.com`
   *  - public installs → the platform's own hostname (e.g. orbin.example.com);
   *    Cloudflare proxies the CNAME to the origin server. Empty when only the
   *    A/AAAA method is possible. */
  cnameTarget: string;
  /** Public origin IPs for the A/AAAA method (public installs only). */
  ipv4?: string;
  ipv6?: string;
}

/** A public platform hostname we can accept as a CNAME target (not localhost,
 *  not an IP literal, not a bare single label). */
function publicSiteHost(): string | null {
  const site = process.env.ORBIN_SITE?.replace(/^\./, "").trim().toLowerCase();
  if (!site) return null;
  if (!site.includes(".")) return null;
  if (site === "localhost" || site.endsWith(".localhost")) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(site)) return null;
  return site;
}

/**
 * How custom domains reach THIS installation. Tunnel installs point their
 * CNAME at `<uuid>.cfargotunnel.com`; public-IP installs (behind Cloudflare
 * proxied DNS) point at the platform's own hostname, or A/AAAA records at
 * the public IPs. Throws when neither is configured.
 */
export function getCustomDomainTarget(): CustomDomainTarget {
  const tunnelId = process.env.CLOUDFLARED_TUNNEL_ID ?? process.env.CLOUDFLARE_TUNNEL_ID;
  if (tunnelId) {
    return { kind: "tunnel", cnameTarget: `${tunnelId}.cfargotunnel.com` };
  }
  const ipv4 = process.env.ORBIN_PUBLIC_IPV4?.trim() || undefined;
  const ipv6 = process.env.ORBIN_PUBLIC_IPV6?.trim() || undefined;
  const site = publicSiteHost();
  if (ipv4 || ipv6 || site) {
    return { kind: "origin", cnameTarget: site ?? "", ipv4, ipv6 };
  }
  throw new Error(
    "Custom domains are not configured for this deployment topology: set " +
      "CLOUDFLARED_TUNNEL_ID (tunnel installs) or ORBIN_PUBLIC_IPV4 / " +
      "ORBIN_PUBLIC_IPV6 (public-IP installs) in the API environment.",
  );
}

// Cloudflare published IP ranges (https://www.cloudflare.com/ips/).
const CF_V4 = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
  "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
  "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
];
const CF_V6 = [
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
  "2a06:98c0::/29", "2c0f:f248::/32",
];

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}
function inV4Cidr(ip: string, cidr: string): boolean {
  const [base, bitsRaw] = cidr.split("/");
  const bits = Number(bitsRaw);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((ipv4ToInt(ip) ^ ipv4ToInt(base!)) & mask) === 0;
}
/** Expand an IPv6 address to its 8 groups for prefix comparison. */
function ipv6Groups(ip: string): number[] {
  let head: string[] = [], tail: string[] = [];
  const halves = ip.split("::");
  if (halves.length === 2) { head = halves[0] ? halves[0].split(":") : []; tail = halves[1] ? halves[1].split(":") : []; }
  else head = ip.split(":");
  const missing = 8 - head.length - tail.length;
  const groups = [...head, ...Array.from({ length: Math.max(0, missing) }, () => "0"), ...tail];
  return groups.map(g => parseInt(g === "" ? "0" : g, 16));
}
function inV6Cidr(ip: string, cidr: string): boolean {
  const [base, bitsRaw] = cidr.split("/");
  const bits = Number(bitsRaw);
  const a = ipv6Groups(ip), b = ipv6Groups(base!);
  for (let i = 0; i < 8; i++) {
    const shift = Math.min(16, Math.max(0, bits - i * 16));
    if (shift === 0) return true;
    const mask = shift === 16 ? 0xffff : ((0xffff << (16 - shift)) & 0xffff);
    if ((a[i]! & mask) !== (b[i]! & mask)) return false;
  }
  return true;
}
export function isCloudflareIp(ip: string): boolean {
  if (ip.includes(":")) return CF_V6.some(cidr => inV6Cidr(ip.toLowerCase(), cidr));
  return CF_V4.some(cidr => inV4Cidr(ip, cidr));
}

async function resolveAll(domain: string): Promise<string[]> {
  const out: string[] = [];
  await resolve4(domain).then(r => out.push(...r), () => {});
  await resolve6(domain).then(r => out.push(...r), () => {});
  return out;
}

/** Fetch `https://<domain>/` with a short timeout; never throws. */
async function probe(domain: string): Promise<{ status?: number; body: string; cfError?: string; fromOrbin: boolean; networkError?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`https://${domain}/`, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
      headers: { "User-Agent": "Orbin-Domain-Verify/1.0", Accept: "text/html,*/*" },
    } as RequestInit);
    const body = await res.text().catch(() => "");
    const match = body.match(/error code:\s*(\d{3,4})/i);
    return { status: res.status, body: body.slice(0, 2000), cfError: match?.[1], fromOrbin: res.headers.get(ORBIN_ORIGIN_MARKER) === "1" };
  } catch (err) {
    return { body: "", fromOrbin: false, networkError: err instanceof Error ? (err.name === "AbortError" ? "timeout" : err.message) : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Check a custom domain end to end. `verified` is true only once a request to
 * the domain reaches Orbin through Cloudflare.
 */
export async function verifyDomainDns(domain: string, opts: { sameZone?: boolean } = {}): Promise<DomainCheck> {
  let addresses: string[];
  try {
    addresses = await resolveAll(domain);
  } catch {
    addresses = [];
  }
  const target = (() => {
    try {
      return getCustomDomainTarget();
    } catch {
      return null;
    }
  })();
  const cnameTarget = target?.cnameTarget || "this Orbin installation's hostname";
  const directNote =
    target?.kind === "origin" && target.ipv4
      ? ` or an A record to ${target.ipv4}`
      : "";

  if (addresses.length === 0) {
    return {
      verified: false, reason: "dns_missing",
      error: `No DNS record found for ${domain} yet. Add a CNAME record pointing to ${cnameTarget}${target?.kind === "origin" ? directNote : ""} (proxy / orange cloud ON), wait a minute, then click Verify.`,
    };
  }
  const nonCloudflare = addresses.filter(ip => !isCloudflareIp(ip));
  if (nonCloudflare.length === addresses.length) {
    return {
      verified: false, reason: "not_cloudflare", addresses,
      error:
        target?.kind === "tunnel"
          ? `${domain} resolves to ${nonCloudflare.slice(0, 2).join(", ")} — not Cloudflare. Point the CNAME at ${cnameTarget} and enable the Cloudflare proxy (orange cloud). A/AAAA records cannot be used: this Orbin installation is only reachable through the Cloudflare Tunnel.`
          : `${domain} resolves to ${nonCloudflare.slice(0, 2).join(", ")} — not Cloudflare. Point the CNAME at ${cnameTarget} and enable the Cloudflare proxy (orange cloud)${directNote}.`,
    };
  }

  const result = await probe(domain);
  if (result.networkError) {
    return {
      verified: false, reason: "probe_failed", addresses,
      error: result.networkError === "timeout"
        ? `DNS for ${domain} is correct, but Cloudflare did not answer in time. Wait a minute and click Verify again.`
        : `DNS for ${domain} is correct, but the HTTPS check failed (${result.networkError}). This is usually a certificate still being issued — wait a minute and click Verify again.`,
    };
  }
  const cfError = result.cfError ?? (result.status && result.status >= 500 ? String(result.status) : undefined);
  if (result.status === 530 || cfError === "1033") {
    return {
      verified: false, reason: "tunnel_not_routing", addresses, httpStatus: result.status,
      error:
        target?.kind === "tunnel"
          ? `DNS is set up correctly, but Cloudflare is not routing ${domain} to Orbin (error 1033). ` +
            "Cloudflare only routes a *.cfargotunnel.com CNAME when the domain is in the same Cloudflare account as the tunnel. " +
            `Add ${domain.split(".").slice(-2).join(".")} to the Cloudflare account that hosts ${process.env.ORBIN_DOMAIN ?? "the Orbin domain"} (or add it there as a Public Hostname of the Orbin tunnel), then click Verify.`
          : `Cloudflare is answering for ${domain} but the routing is broken (error 1033) — the record currently points at a Cloudflare Tunnel that does not serve this hostname. ` +
            `Replace the DNS record with a CNAME to ${cnameTarget}${directNote} (proxy ON), then click Verify.`,
    };
  }
  if (cfError === "1016") {
    return {
      verified: false, reason: "tunnel_down", addresses, httpStatus: result.status,
      error: "Cloudflare knows this domain but the Orbin tunnel is offline right now. Try again in a few minutes.",
    };
  }
  if (result.status === 525 || result.status === 526 || result.status === 527) {
    return {
      verified: false, reason: "ssl_pending", addresses, httpStatus: result.status,
      error: `Cloudflare is still issuing the certificate for ${domain} (HTTP ${result.status}). Wait a minute and click Verify again.`,
    };
  }
  if (!opts.sameZone && !result.fromOrbin) {
    return {
      verified: false, reason: "other_origin", addresses, httpStatus: result.status,
      error:
        `${domain} is on Cloudflare, but Cloudflare is sending its traffic to another server instead of Orbin. ` +
        `Replace the existing DNS record with a CNAME to ${cnameTarget} (proxy ON).`,
    };
  }
  return { verified: true, reason: "ok", addresses, httpStatus: result.status };
}
