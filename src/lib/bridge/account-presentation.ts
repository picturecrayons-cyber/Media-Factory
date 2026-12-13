/**
 * Account-page-only presentation for the existing global Super Admin profile.
 *
 * This is deliberately not an authorization predicate. Server-side RBAC continues
 * to use the fail-closed actor mapping in session.ts.
 */
export function isGlobalSuperAdminAccountDisplay(
  accountType: string,
  internalRole: string | null,
): boolean {
  return accountType === "studio" && internalRole === "super_admin";
}
