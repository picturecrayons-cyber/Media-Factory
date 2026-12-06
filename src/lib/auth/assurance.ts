import { Buffer } from "node:buffer";
import { requiresInternalMfa } from "./mfa-policy.ts";

/** Call only after authMiddleware has verified the Supabase JWT signature. */
export function assertAal2BearerToken(token?: string): void {
  if (!token) throw new Error("MFA_REQUIRED");
  try {
    const payload = token.split(".")[1];
    if (!payload) throw new Error("MFA_REQUIRED");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { aal?: string };
    if (claims.aal !== "aal2") throw new Error("MFA_REQUIRED");
  } catch {
    throw new Error("MFA_REQUIRED");
  }
}

/** Enforce AAL2 for privileged internal roles; Viewer and SaaS accounts are exempt. */
export function assertInternalAal2(actor: { internalRole?: string | null }, token?: string): void {
  if (requiresInternalMfa(actor.internalRole)) assertAal2BearerToken(token);
}
