import assert from "node:assert/strict";
import test from "node:test";
import { createHmac, timingSafeEqual } from "node:crypto";

const secret = "loop-catalog-test-secret";
const body = JSON.stringify({ method: "GET", path: "/api/loop/catalog" });
const timestamp = "1795910400";
const signature = createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");

function verify(raw: string, ts: string, sig: string, key: string, nowMs = 1795910400000) {
  if (!/^\d{10}$/.test(ts) || !/^[a-f0-9]{64}$/i.test(sig) || !key) return false;
  const seconds = Number(ts);
  if (!Number.isSafeInteger(seconds) || Math.abs(Math.floor(nowMs / 1000) - seconds) > 60) return false;
  const expected = createHmac("sha256", key).update(ts + "." + raw).digest();
  const received = Buffer.from(sig, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
test("Loop catalogue HMAC accepts exact GET contract inside timestamp window", () => {
  assert.equal(verify(body, timestamp, signature, secret), true);
});
test("Loop catalogue HMAC rejects changed body, timestamp, signature and secret", () => {
  assert.equal(verify(body + " ", timestamp, signature, secret), false);
  assert.equal(verify(body, timestamp, signature, secret, 1795910520000), false);
  assert.equal(verify(body, timestamp, "bad", secret), false);
  assert.equal(verify(body, timestamp, signature, ""), false);
});
