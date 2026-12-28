import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

// Block non-public and special-use destinations before opening a socket.
const blocked = new BlockList();
const mapped = new BlockList();
mapped.addSubnet("::ffff:0:0", 96, "ipv6");
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(address, bits, "ipv4");
for (const [address, bits] of [
  ["::", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48],
  ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["2002::", 16],
  ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(address, bits, "ipv6");

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  return !family || (family === 6 && mapped.check(address, "ipv6")) ||
    blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

export function isPrivateUrl(url: URL): boolean {
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return true;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
    host.endsWith(".internal") || host.endsWith(".svc")) return true;
  return isIP(host) !== 0 && isPrivateAddress(host);
}

export type McpAddressResolver = (host: string) => Promise<Array<{ address: string; family: number }>>;

/** Resolve every address and return a validated address for the socket to pin. */
export async function resolvePublicMcpAddress(
  url: URL, resolve: McpAddressResolver = host => lookup(host, { all: true, verbatim: true }),
): Promise<{ address: string; family: 4 | 6 }> {
  if (isPrivateUrl(url)) throw new Error("MCP endpoint must use a public HTTP address.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(host);
  const addresses = literal ? [{ address: host, family: literal }] : await resolve(host);
  if (!addresses.length || addresses.some(item => (item.family !== 4 && item.family !== 6) ||
    isIP(item.address) !== item.family || isPrivateAddress(item.address))) {
    throw new Error("MCP endpoint resolves to a private or invalid address.");
  }
  return addresses[0] as { address: string; family: 4 | 6 };
}
