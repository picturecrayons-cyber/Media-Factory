import type { InternalRole } from "./types.ts";

export type LegalEvidenceActor = {
  userId: string;
  emailVerified: boolean;
  internalRole: InternalRole | null;
  organizationId?: string | null;
};

export type LegalEvidenceTitleOwner = {
  ownerUserId: string;
  ownerOrganizationId?: string | null;
};

export function hasLegalEvidenceConflict(
  actor: LegalEvidenceActor,
  title: LegalEvidenceTitleOwner,
): boolean {
  if (actor.userId === title.ownerUserId) return true;
  return Boolean(
    actor.organizationId &&
    title.ownerOrganizationId &&
    actor.organizationId === title.ownerOrganizationId
  );
}

export function canRetrieveLegalEvidence(
  actor: LegalEvidenceActor,
  title: LegalEvidenceTitleOwner,
  hasActiveAssignment: boolean,
): boolean {
  if (!actor.emailVerified || hasLegalEvidenceConflict(actor, title)) return false;
  if (actor.internalRole === "super_admin") return true;
  return actor.internalRole === "legal_reviewer" && hasActiveAssignment;
}

export function canReviewLegalEvidence(
  actor: LegalEvidenceActor,
  title: LegalEvidenceTitleOwner,
  hasActiveAssignment: boolean,
): boolean {
  return actor.emailVerified &&
    actor.internalRole === "legal_reviewer" &&
    hasActiveAssignment &&
    !hasLegalEvidenceConflict(actor, title);
}

export function canAssignLegalReviewer(
  actor: LegalEvidenceActor,
  title: LegalEvidenceTitleOwner,
  reviewer: LegalEvidenceActor,
): boolean {
  return actor.emailVerified &&
    actor.internalRole === "super_admin" &&
    !hasLegalEvidenceConflict(actor, title) &&
    reviewer.emailVerified &&
    reviewer.internalRole === "legal_reviewer" &&
    !hasLegalEvidenceConflict(reviewer, title);
}
