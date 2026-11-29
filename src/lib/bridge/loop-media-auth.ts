import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verify the Loop-to-Bridge request signature against the exact transmitted body.
 * The short timestamp window limits replay exposure; every accepted request still
 * rechecks publication, rights, QC, Legal, identity, entitlement and asset state.
 */
export function verifyLoopMediaSignature(
  rawBody: string,
  timestamp: string,
  signature: string,
  secret: string,
  nowMs = Date.now(),
): boolean {
  if (!/^\\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature) || !secret) return false;
  const requestTime = Number(timestamp);
  if (!Number.isSafeInteger(requestTime) || Math.abs(Math.floor(nowMs / 1000) - requestTime) > 60) return false;
  const expected = createHmac("sha256", secret).update(timestamp + "." + rawBody).digest("hex");
  const left = Buffer.from(signature.toLowerCase(), "hex");
  const right = Buffer.from(expected, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

/** null means no Range header; undefined means malformed or unsupported multi-range. */
export function parseSingleByteRange(value: string | null): string | null | undefined {
  if (value === null) return null;
  if (value.length > 100 || value.includes(",")) return undefined;
  return /^bytes=(?:\\d+-\\d*|-\\d+)$/.test(value) ? value : undefined;
}
