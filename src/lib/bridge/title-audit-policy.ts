export function assertSuperAdminAuditAccess(internalRole: string | null | undefined): void {
  if (internalRole !== "super_admin") {
    throw new Error("Global Super Admin access required");
  }
}
