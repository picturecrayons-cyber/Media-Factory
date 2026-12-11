export type TitleEvidenceReviewRole = "LEGAL" | "RIGHTS" | "QC" | "DISTRIBUTION";
export type EvidenceActor = {
  userId: string;
  internalRole: string | null;
  /** Profile organization loaded by the server, never accepted from client input. */
  organizationId?: string | null;
};

export function requiredProfileRole(role: TitleEvidenceReviewRole): string {
  if (role === "LEGAL" || role === "RIGHTS") return "legal_reviewer";
  if (role === "QC") return "qc_reviewer";
  return "admin";
}

/** Private evidence is visible only to an assigned reviewer for that discipline. */
export function canInspectTitleEvidence(input: {
  actor: EvidenceActor;
  reviewerRole: TitleEvidenceReviewRole;
  assigned: boolean;
}): boolean {
  if (input.reviewerRole === "LEGAL" || input.reviewerRole === "RIGHTS" || input.reviewerRole === "QC") {
    return Boolean(input.assigned && input.actor.internalRole === requiredProfileRole(input.reviewerRole));
  }
  return Boolean(input.assigned && input.actor.internalRole === "admin");
}

export function canReviewTitleEvidence(input: {
  actor: EvidenceActor;
  reviewerRole: TitleEvidenceReviewRole;
  assigned: boolean;
  ownerUserId: string;
  uploadedBy: string;
  ownerOrganizationId?: string | null;
  reviewerOrganizationId?: string | null;
  organizationConflictChecked?: boolean;
}): boolean {
  const orgCheckRequired = input.reviewerRole === "LEGAL" || input.reviewerRole === "RIGHTS";
  const orgConflict = Boolean(
    input.ownerOrganizationId &&
    input.reviewerOrganizationId &&
    input.ownerOrganizationId === input.reviewerOrganizationId
  );
  return Boolean(
    input.assigned &&
    input.actor.internalRole === requiredProfileRole(input.reviewerRole) &&
    input.actor.userId !== input.ownerUserId &&
    input.actor.userId !== input.uploadedBy &&
    (!orgCheckRequired || (input.organizationConflictChecked === true && !orgConflict))
  );
}

export function isTitleEvidenceChecklistReady(total: number, verified: number): boolean {
  return Number.isInteger(total) && Number.isInteger(verified) && total > 0 && verified === total;
}
