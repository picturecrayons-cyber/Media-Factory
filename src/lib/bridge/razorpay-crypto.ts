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
 * Every deployment must explicitly declare its Razorpay mode. Missing or
 * unknown modes fail closed; key prefixes must agree with the declared mode.
 */
export function isRazorpayKeyAllowedForMode(
  keyId: string | null | undefined,
  mode: string | null | undefined,
): boolean {
  const normalized = (mode || "").trim().toLowerCase();
  if (!normalized) return false;
  if (!keyId) return false;
  if (normalized !== "test" && normalized !== "live" && normalized !== "production") return false;
  const keyMode = normalized === "production" ? "live" : normalized;
  return keyId.startsWith(["rzp", keyMode, ""].join("_"));
}
