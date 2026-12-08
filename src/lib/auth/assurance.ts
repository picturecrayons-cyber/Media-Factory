import { Buffer } from "node:buffer";

/**
 * Call only after authMiddleware has verified the Supabase JWT signature.
 * Internal/staff permissions always require AAL2; ordinary Studio/Creator
 * owner workflows remain available to their authenticated account sessions.
 */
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

export function assertInternalAal2(
  actor: { internalRole?: string | null },
  token?: string,
): void {
  if (actor.internalRole === "super_admin") assertAal2BearerToken(token);
}
