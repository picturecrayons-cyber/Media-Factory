export const MFA_REQUIRED_INTERNAL_ROLES = [
  "admin",
  "qc_reviewer",
  "legal_reviewer",
  "finance",
  "super_admin",
] as const;

export type MfaRequiredInternalRole = (typeof MFA_REQUIRED_INTERNAL_ROLES)[number];

/** Ordinary SaaS account roles and read-only internal viewer do not require MFA. */
export function requiresInternalMfa(role?: string | null): role is MfaRequiredInternalRole {
  return role != null && (MFA_REQUIRED_INTERNAL_ROLES as readonly string[]).includes(role);
}
