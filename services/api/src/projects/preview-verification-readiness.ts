type BuildStatus = { version: number; phase: "building" | "ready" | "failed" };

/** Wait for two observations of the same completed build before opening a browser. */
export async function waitForStablePreview(
  readStatus: () => BuildStatus | undefined,
  options: { timeoutMs?: number; intervalMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ state: "ready"; version?: number } | { state: "failed" | "timeout" }> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const deadline = now() + (options.timeoutMs ?? 240_000);
  let previous: number | undefined;
  while (now() < deadline) {
    const status = readStatus();
    if (!status) return { state: "ready" };
    if (status.phase === "failed") return { state: "failed" };
    if (status.phase === "ready" && previous === status.version) {
      return { state: "ready", version: status.version };
    }
    previous = status.phase === "ready" ? status.version : undefined;
    await sleep(options.intervalMs ?? 750);
  }
  return { state: "timeout" };
}
