import type { InternalRole } from "./types.ts";

export type AdminReviewDecision = "ACCEPT" | "PASS" | "FAIL" | "APPROVE" | "REJECT";

/**
 * Keep intake, QC and Legal decisions separated by reviewer role.
 * Super Admin can accept intake but cannot substitute for the independent
 * QC or Legal reviewer. Read access is governed separately.
 */
export function assertAdminReviewDecision(
  role: InternalRole | null,
  decision: AdminReviewDecision,
): void {
  const requiredRole: InternalRole =
    decision === "ACCEPT" ? "super_admin" :
    decision === "PASS" || decision === "FAIL" ? "qc_reviewer" :
    "legal_reviewer";

  if (role !== requiredRole) {
    throw new Error("Forbidden: decision requires the designated reviewer role");
  }
}
