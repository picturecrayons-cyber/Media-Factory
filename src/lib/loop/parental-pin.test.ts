import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const PIN_PATTERN = /^\d{4,6}$/;
function pinHash(pin: string, salt: string): string {
  return createHash("sha256").update(salt, "utf8").update(":", "utf8").update(pin, "utf8").digest("hex");
}
function verify(pin: string, salt: string, storedHash: string): boolean {
  const actual = Buffer.from(pinHash(pin, salt), "hex");
  const expected = Buffer.from(storedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

test("parent PIN accepts only 4–6 decimal digits", () => {
  for (const pin of ["1234", "123456"]) assert.equal(PIN_PATTERN.test(pin), true);
  for (const pin of ["123", "1234567", "12a4", "", "１２３４"]) assert.equal(PIN_PATTERN.test(pin), false);
});

test("parent PIN hash is salted and verifies only the correct PIN", () => {
  const pin = "4826";
  const saltA = randomBytes(32).toString("hex");
  const saltB = randomBytes(32).toString("hex");
  const hashA = pinHash(pin, saltA);
  const hashB = pinHash(pin, saltB);
  assert.notEqual(hashA, hashB);
  assert.equal(verify(pin, saltA, hashA), true);
  assert.equal(verify("1111", saltA, hashA), false);
  assert.equal(verify(pin, saltB, hashA), false);
});

test("PIN digest comparison rejects malformed stored hashes", () => {
  assert.equal(verify("1234", "salt", "not-a-digest"), false);
});
