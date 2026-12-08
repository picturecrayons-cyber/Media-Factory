export type TransferActor = {
  userId: string;
  role: string | null;
  accountType: string;
  organizationId?: string | null;
};

export function canRequestTitleOwnerTransfer(input: {
  actor: TransferActor;
  titleId: string;
  expectedSourceUserId: string;
  destinationUserId: string;
  currentOwnerUserId: string;
  currentOwnerAccountType: string;
  currentOwnerOrganizationId: string | null;
  destinationAccountType: string;
  destinationInternalRole: string | null;
  destinationEmailVerified: boolean;
  activeHold: boolean;
}): { allowed: boolean; reason: string | null } {
  const allowedTitles = new Set([
    "cb8c141dc72d727a53a4f35d8851e100",
    "f15e0a5385aaf8365f6ad730de747da0",
    "858f0ec5a11bc9acd2e9c20266541a3a",
  ]);
  if (!allowedTitles.has(input.titleId)) return { allowed: false, reason: "TITLE_OUT_OF_SCOPE" };
  if (input.activeHold) return { allowed: false, reason: "ACTIVE_OWNERSHIP_HOLD" };
  if (input.actor.role !== null && !(input.titleId === "858f0ec5a11bc9acd2e9c20266541a3a" && input.actor.role === "super_admin")) return { allowed: false, reason: "INTERNAL_STAFF_CANNOT_REQUEST_AS_OWNER" };
  if (input.actor.userId !== input.expectedSourceUserId) return { allowed: false, reason: "SOURCE_ACCOUNT_NOT_REQUESTED_SOURCE" };
  if (input.actor.userId === input.destinationUserId) return { allowed: false, reason: "SOURCE_EQUALS_DESTINATION" };
  if (input.actor.userId !== input.currentOwnerUserId) return { allowed: false, reason: "SOURCE_OWNER_MISMATCH" };
  if (input.actor.accountType !== input.currentOwnerAccountType) return { allowed: false, reason: "SOURCE_ACCOUNT_TYPE_MISMATCH" };
  if (input.currentOwnerAccountType === "studio" && (!input.actor.organizationId || input.actor.organizationId !== input.currentOwnerOrganizationId)) {
    return { allowed: false, reason: "SOURCE_ORGANIZATION_MISMATCH" };
  }
  if (input.currentOwnerAccountType === "independent_creator" && input.currentOwnerOrganizationId !== null) {
    return { allowed: false, reason: "INVALID_SOURCE_SCOPE" };
  }
  if (input.destinationAccountType !== "independent_creator" || input.destinationInternalRole !== null || !input.destinationEmailVerified) {
    return { allowed: false, reason: "INVALID_DESTINATION_ACCOUNT" };
  }
  return { allowed: true, reason: null };
}

export function canReviewTitleOwnerTransfer(input: {
  actorRole: string | null;
  actorUserId: string;
  requestedBy: string;
  sourceOwnerUserId: string;
  destinationUserId: string;
  evidenceParties: string[];
  assignedToTitle: boolean;
}): boolean {
  if (input.actorRole !== "legal_reviewer" || !input.assignedToTitle) return false;
  const conflicted = new Set([
    input.requestedBy,
    input.sourceOwnerUserId,
    input.destinationUserId,
    ...input.evidenceParties,
  ]);
  return !conflicted.has(input.actorUserId);
}

export function canExecuteTitleOwnerTransfer(input: {
  actorRole: string | null;
  actorUserId: string;
  requestedBy: string;
  sourceOwnerUserId: string;
  destinationUserId: string;
  legalReviewerUserId: string;
}): boolean {
  if (input.actorRole !== "super_admin") return false;
  return !new Set([
    input.requestedBy,
    input.sourceOwnerUserId,
    input.destinationUserId,
    input.legalReviewerUserId,
  ]).has(input.actorUserId);
}
