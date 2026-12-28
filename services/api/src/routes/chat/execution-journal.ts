import { createHash } from "node:crypto";

export interface JournalKey {
  projectId: string;
  userId: string;
  sessionId: string;
  callId: string;
  toolName: string;
  hash: string;
}

export interface JournalEntry {
  toolName: string;
  hash: string;
  status: "running" | "completed" | "uncertain";
  result?: unknown;
}

export interface ToolJournal {
  claim(key: JournalKey): Promise<{ acquired: true } | { acquired: false; entry: JournalEntry }>;
  complete(key: JournalKey, result: unknown): Promise<void>;
  uncertain(key: JournalKey): Promise<void>;
}

export function fingerprintToolArguments(args: unknown): string {
  const json = JSON.stringify(args, (_key, value: unknown) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
    }
    return value;
  });
  if (json === undefined || Buffer.byteLength(json) > 2 * 1024 * 1024) {
    throw new Error("Tool arguments cannot be journaled.");
  }
  return createHash("sha256").update(json).digest("hex");
}

/** A claimed action is never automatically executed again after interruption. */
export async function runJournaledTool<T>(journal: ToolJournal, key: JournalKey, execute: () => Promise<T>): Promise<T> {
  const claim = await journal.claim(key);
  if (!claim.acquired) {
    if (claim.entry.toolName !== key.toolName || claim.entry.hash !== key.hash) {
      throw new Error("Tool call does not match the original action.");
    }
    if (claim.entry.status === "completed") return claim.entry.result as T;
    throw new Error("This action is running or its outcome is unknown. Inspect the current state before retrying.");
  }
  let result: T;
  try {
    result = await execute();
  } catch (error) {
    await journal.uncertain(key).catch(() => {});
    throw error;
  }
  try {
    await journal.complete(key, result);
  } catch {
    // The action already ran. Preserve its result for this caller and prevent
    // another execution if the journal could not record the outcome.
    await journal.uncertain(key).catch(() => {});
    console.warn("[Agent] Could not persist a tool outcome; replay is blocked.");
  }
  return result;
}
