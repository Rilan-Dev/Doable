/**
 * Which deployment this web container is running. The value changes on every
 * restart, so a client that sees it change knows its tab still holds the
 * previous build's JavaScript and should reload (see components/build-watcher).
 */
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ boot: process.env.ORBIN_BOOT_TS ?? "unknown" });
}
