import { createHash } from "node:crypto";

function stable(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + stable(record[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "undefined";
}

export function toolResultSucceeded(result: unknown, success?: unknown): boolean {
  if (success === false) return false;
  let value = result as Record<string, unknown> | null;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return true; }
  }
  if (!value || typeof value !== "object") return true;
  if (value.success === false || ["failure", "denied", "rejected"].includes(String(value.resultType))) return false;
  if (typeof value.textResultForLlm === "string") {
    try { return JSON.parse(value.textResultForLlm)?.success !== false; } catch { /* plain text */ }
  }
  return true;
}

/** Bound repeated identical failures while allowing the model to change strategy. */
export class ToolFailureGuard {
  private last = "";
  private count = 0;
  reset() { this.last = ""; this.count = 0; }
  private key(name: string, args: unknown) {
    return createHash("sha256").update(name).update("\0").update(stable(args)).digest("hex");
  }
  denial(name: string, args: unknown): string | undefined {
    if (this.count >= 3 && this.last === this.key(name, args)) {
      return "This exact tool call failed three times. Re-read the relevant source or diagnostics, change the arguments, or explain the blocker to the user.";
    }
  }
  record(name: string, args: unknown, result: unknown): string | undefined {
    if (toolResultSucceeded(result)) { this.reset(); return; }
    const key = this.key(name, args);
    this.count = key === this.last ? this.count + 1 : 1;
    this.last = key;
    if (this.count >= 2) return "This tool call has failed repeatedly. Inspect the error and change your approach before retrying.";
  }
}
