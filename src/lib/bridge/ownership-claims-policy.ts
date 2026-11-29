import type { Actor } from "./rbac.ts";
import { hasStaffPermission } from "./rbac.ts";

/** Claimants can submit only from their own verified Creator identity. */
export function canSubmitOwnershipClaim(actor: Actor): boolean {
  return actor.emailVerified &&
    actor.accountType === "independent_creator" &&
    actor.internalRole === null;
}

/** Legal evidence and decisions are restricted to Legal Reviewer / Super Admin. */
export function canReviewOwnershipClaim(actor: Actor): boolean {
  return actor.emailVerified &&
    (actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin") &&
    hasStaffPermission(actor, "title.rights_review");
}

export function canReadOwnershipClaimAsClaimant(
  actor: Actor,
  claimantUserId: string,
): boolean {
  return canSubmitOwnershipClaim(actor) && actor.userId === claimantUserId;
}
