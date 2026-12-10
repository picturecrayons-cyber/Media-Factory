export function canEditOwnershipLegalClaim(input: {
  submissionStatus: string;
  legalStatus: string | null;
  intakeStatus: string | null;
}): boolean {
  if (!["DRAFT", "NEEDS_CORRECTION"].includes(input.submissionStatus)) return false;
  if (input.intakeStatus === "REJECTED") return false;
  if (["UNDER_LEGAL_REVIEW", "APPROVED", "REJECTED"].includes(input.legalStatus ?? "")) return false;
  if (input.legalStatus === "SUBMITTED" && input.intakeStatus !== "CORRECTIONS_REQUESTED") return false;
  return true;
}

export function canInitiateExistingTitleClaim(input: {
  actorRole: string | null;
  accountType: string;
  actorUserId: string;
  canonicalOwnerUserId: string;
  actorOrganizationId?: string | null;
  canonicalOwnerOrganizationId?: string | null;
}): boolean {
  return input.actorRole === null
    && ["independent_creator", "studio"].includes(input.accountType)
    && input.actorUserId !== input.canonicalOwnerUserId
    && !(input.actorOrganizationId && input.actorOrganizationId === input.canonicalOwnerOrganizationId);
}

export function canDecideOwnershipLegalPackage(input: {
  actorRole: string | null;
  actorUserId: string;
  claimantUserId: string;
}): boolean {
  return input.actorRole === "legal_reviewer" && input.actorUserId !== input.claimantUserId;
}

export function canDecideOwnershipLegalIntake(input: {
  actorRole: string | null;
  actorUserId: string;
  claimantUserId: string;
}): boolean {
  return input.actorRole === "super_admin" && input.actorUserId !== input.claimantUserId;
}

export function canReadOwnershipLegalEvidence(actorRole: string | null): boolean {
  return actorRole === "admin" || actorRole === "legal_reviewer" || actorRole === "super_admin";
}
