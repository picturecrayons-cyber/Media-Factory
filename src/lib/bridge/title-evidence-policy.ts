export type TitleEvidenceReviewRole = "LEGAL" | "RIGHTS" | "QC" | "DISTRIBUTION";
export type EvidenceActor = { userId: string; internalRole: string | null };

export function requiredProfileRole(role: TitleEvidenceReviewRole): string {
  if (role === "LEGAL" || role === "RIGHTS") return "legal_reviewer";
  if (role === "QC") return "qc_reviewer";
  return "admin";
}

export function canInspectTitleEvidence(input: {
  actor: EvidenceActor;
  reviewerRole: TitleEvidenceReviewRole;
  assigned: boolean;
}): boolean {
  if (input.actor.internalRole === "admin" || input.actor.internalRole === "super_admin") return true;
  return input.assigned && input.actor.internalRole === requiredProfileRole(input.reviewerRole);
}

export function canReviewTitleEvidence(input: {
  actor: EvidenceActor;
  reviewerRole: TitleEvidenceReviewRole;
  assigned: boolean;
  ownerUserId: string;
  uploadedBy: string;
}): boolean {
  return Boolean(
    input.assigned &&
    input.actor.internalRole === requiredProfileRole(input.reviewerRole) &&
    input.actor.userId !== input.ownerUserId &&
    input.actor.userId !== input.uploadedBy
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
