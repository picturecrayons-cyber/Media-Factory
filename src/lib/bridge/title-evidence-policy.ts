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

/**
 * Private evidence is visible only to a verified internal reviewer assigned
 * to the matching title and discipline. Admin/Super Admin remain able to
 * inspect sanitized operational metadata, but not the underlying documents.
 */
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

/**
 * A decision requires a matching active assignment and strict separation
 * from the title owner, evidence uploader and any known owner organization.
 * Missing organization data is not treated as proof of independence: callers
 * must pass the server-resolved profile and title organizations.
 */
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

export function hasIndependentLegalEvidence(input: {
  ownership_accepted: boolean;
  agreement_accepted: boolean;
}): boolean {
  return input.ownership_accepted === true && input.agreement_accepted === true;
}
