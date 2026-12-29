/**
 * Share-link password hashing and verification.
 *
 * Run: node --import tsx --test services/api/src/lib/__tests__/share-password.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hashSharePassword, verifySharePassword } from "../share-password.js";

test("hashes are salted, so the same password never hashes identically twice", () => {
  const a = hashSharePassword("correct horse");
  const b = hashSharePassword("correct horse");
  assert.notEqual(a, b);
  assert.match(a, /^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
});

test("verifies the right password and rejects wrong, empty or malformed stored values", () => {
  const stored = hashSharePassword("correct horse");
  assert.equal(verifySharePassword("correct horse", stored), true);
  assert.equal(verifySharePassword("correct hors", stored), false);
  assert.equal(verifySharePassword("", stored), false);
  assert.equal(verifySharePassword("correct horse", ""), false);
  assert.equal(verifySharePassword("correct horse", "scrypt:zz:not-hex"), false);
  assert.equal(verifySharePassword("correct horse", "plain:aa:bb"), false);
});
