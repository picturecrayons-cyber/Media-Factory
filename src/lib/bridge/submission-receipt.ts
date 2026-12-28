/** Pure submission receipt + owner-submission lifecycle rules (no DB). */

export const SUBMISSION_NOT_APPROVAL_COPY =
  "Submission is not QC, legal or rights approval, and it is not Loop publication. Bridge reviews first; nothing is shown anywhere without your agreement.";

/** Stable receipt reference derived from the existing title record — no new table. */
export function submissionReceiptReference(titleId: string): string {
  const clean = titleId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 10).toUpperCase();
  return `BR-${clean || "SUBMISSION"}`;
}

export type OwnerSubmissionStatus = "DRAFT" | "SUBMITTED" | "NEEDS_CORRECTION" | "ACCEPTED_INTAKE";

export const OWNER_SUBMISSION_TRANSITIONS: Record<OwnerSubmissionStatus, readonly OwnerSubmissionStatus[]> = {
  DRAFT: ["SUBMITTED"],
  SUBMITTED: ["NEEDS_CORRECTION", "ACCEPTED_INTAKE"],
  NEEDS_CORRECTION: ["SUBMITTED"],
  ACCEPTED_INTAKE: [],
};

export function canTransitionOwnerSubmission(from: string, to: OwnerSubmissionStatus): boolean {
  return (OWNER_SUBMISSION_TRANSITIONS[from as OwnerSubmissionStatus] ?? []).includes(to);
}
