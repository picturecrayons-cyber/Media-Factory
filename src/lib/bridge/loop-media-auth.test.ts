import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { parseSingleByteRange, verifyLoopMediaSignature } from "./loop-media-auth.ts";

const secret = "testing-only-secret";
const body = JSON.stringify({
  loopTitleId: "loop-1",
  bridgeTitleId: "bridge-1",
  role: "MASTER",
  userId: "00000000-0000-4000-8000-000000000001",
  territory: "IN",
});
const timestamp = "1795910400";
const signature = createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");

test("accepts a valid HMAC over the exact request body inside the timestamp window", () => {
  assert.equal(verifyLoopMediaSignature(body, timestamp, signature, secret, 1795910400000), true);
});

test("rejects body tampering, stale timestamps, malformed signatures and missing secrets", () => {
  assert.equal(verifyLoopMediaSignature(body + " ", timestamp, signature, secret, 1795910400000), false);
  assert.equal(verifyLoopMediaSignature(body, timestamp, signature, secret, 1795910520000), false);
  assert.equal(verifyLoopMediaSignature(body, timestamp, "not-a-signature", secret, 1795910400000), false);
  assert.equal(verifyLoopMediaSignature(body, timestamp, signature, "", 1795910400000), false);
});

test("accepts a single byte range and absent range", () => {
  assert.equal(parseSingleByteRange(null), null);
  assert.equal(parseSingleByteRange("bytes=0-1023"), "bytes=0-1023");
  assert.equal(parseSingleByteRange("bytes=1024-"), "bytes=1024-");
  assert.equal(parseSingleByteRange("bytes=-512"), "bytes=-512");
});

test("rejects malformed and multi-range requests", () => {
  assert.equal(parseSingleByteRange("bytes=0-10,20-30"), undefined);
  assert.equal(parseSingleByteRange("items=0-10"), undefined);
  assert.equal(parseSingleByteRange("bytes=abc-def"), undefined);
});
