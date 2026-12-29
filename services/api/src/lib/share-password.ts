/** Share-link password hashing (scrypt with a random salt) and constant-time verification. */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// ─── Password hashing ──────────────────────────────────────
export function hashSharePassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export function verifySharePassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split(":");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const calculated = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return calculated.length === expected.length && timingSafeEqual(calculated, expected);
}
