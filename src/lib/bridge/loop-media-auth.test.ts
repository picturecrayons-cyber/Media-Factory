// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseSingleByteRange, verifyLoopMediaSignature } from "./loop-media-auth";

describe("Loop media HMAC contract", () => {
  const secret = "testing-only-secret";
  const body = JSON.stringify({
    loopTitleId: "loop-1",
    bridgeTitleId: "bridge-1",
    role: "MASTER",
    userId: "00000000-0000-4000-8000-000000000001",
    territory: "IN",
  });

  it("accepts a valid signature over the exact body within the timestamp window", () => {
    const timestamp = "1795910400";
    const signature = createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");
    expect(verifyLoopMediaSignature(body, timestamp, signature, secret, 1795910400000)).toBe(true);
  });

  it("rejects body tampering, stale timestamps, malformed signatures and missing secrets", () => {
    const timestamp = "1795910400";
    const signature = createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");
    expect(verifyLoopMediaSignature(body + " ", timestamp, signature, secret, 1795910400000)).toBe(false);
    expect(verifyLoopMediaSignature(body, timestamp, signature, secret, 1795910520000)).toBe(false);
    expect(verifyLoopMediaSignature(body, timestamp, "not-a-signature", secret, 1795910400000)).toBe(false);
    expect(verifyLoopMediaSignature(body, timestamp, signature, "", 1795910400000)).toBe(false);
  });
});

describe("Loop media byte-range validation", () => {
  it("accepts one RFC-style byte range and no range", () => {
    expect(parseSingleByteRange(null)).toBeNull();
    expect(parseSingleByteRange("bytes=0-1023")).toBe("bytes=0-1023");
    expect(parseSingleByteRange("bytes=1024-")).toBe("bytes=1024-");
    expect(parseSingleByteRange("bytes=-512")).toBe("bytes=-512");
  });

  it("rejects malformed and multi-range requests", () => {
    expect(parseSingleByteRange("bytes=0-10,20-30")).toBeUndefined();
    expect(parseSingleByteRange("items=0-10")).toBeUndefined();
    expect(parseSingleByteRange("bytes=abc-def")).toBeUndefined();
  });
});
