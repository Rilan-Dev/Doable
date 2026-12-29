/**
 * Notifies connected clients that the platform theme changed.
 *
 * Fire-and-forget: the WebSocket service is optional infrastructure. Clients
 * that miss the event revalidate on focus, reconnect and navigation, so a
 * failed broadcast never affects the publish transaction.
 */
import type { ActivePlatformTheme } from "@orbin/shared";
import { INTERNAL_SECRET } from "./secrets.js";

const WS_INTERNAL_URL = process.env.WS_INTERNAL_URL ?? "http://localhost:4001";
const BROADCAST_TIMEOUT_MS = 3_000;

export async function broadcastPlatformTheme(theme: ActivePlatformTheme): Promise<void> {
  try {
    await fetch(`${WS_INTERNAL_URL}/internal/broadcast/all`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Secret": INTERNAL_SECRET,
      },
      body: JSON.stringify({ message: { type: "platform:theme-updated", theme } }),
      signal: AbortSignal.timeout(BROADCAST_TIMEOUT_MS),
    });
  } catch {
    // Non-critical — clients revalidate the active version on reconnect/focus.
  }
}
