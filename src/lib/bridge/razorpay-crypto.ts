import { createHmac, timingSafeEqual } from "node:crypto";

export function razorpaySignature(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

export function verifyRazorpaySignature(opts: {
  secret: string;
  body: string;
  signature: string | null | undefined;
}): boolean {
  if (!opts.signature) return false;
  const expected = razorpaySignature(opts.secret, opts.body);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(opts.signature, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function paymentVerifyBody(orderId: string, paymentId: string): string {
  return `${orderId}|${paymentId}`;
}

/**
 * When a deployment explicitly declares a Razorpay mode, the key prefix must
 * agree. An unset mode preserves existing deployment behavior; unknown modes fail closed.
 */
export function isRazorpayKeyAllowedForMode(
  keyId: string | null | undefined,
  mode: string | null | undefined,
): boolean {
  const normalized = (mode || "").trim().toLowerCase();
  if (!normalized) return true;
  if (!keyId) return false;
  if (normalized === "test") return keyId.startsWith("rzp_test_");
  if (normalized === "live" || normalized === "production") return keyId.startsWith("rzp_live_");
  return false;
}
