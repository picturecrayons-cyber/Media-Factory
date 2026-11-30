import type { AccountType, InternalRole } from "./types.ts";

export type ClaimActorPolicy = {
  accountType: AccountType;
  internalRole: InternalRole | null;
  emailVerified: boolean;
};

export function canSubmitIndependentClaim(actor: ClaimActorPolicy): boolean {
  return actor.emailVerified && actor.internalRole === null &&
    (actor.accountType === "independent_creator" || actor.accountType === "studio");
}

export function canReviewIndependentClaim(actor: ClaimActorPolicy): boolean {
  return actor.emailVerified && actor.internalRole === "legal_reviewer";
}

export function canReadIndependentClaimQueue(actor: ClaimActorPolicy): boolean {
  return actor.emailVerified && (actor.internalRole === "legal_reviewer" || actor.internalRole === "admin");
}

export function canReadIndependentClaimEvidence(actor: ClaimActorPolicy): boolean {
  return actor.emailVerified && (actor.internalRole === "legal_reviewer" || actor.internalRole === "admin");
}

export const CLAIM_RELATIONSHIPS = [
  "RIGHTSHOLDER", "AUTHORIZED_REPRESENTATIVE", "PRODUCER", "SUCCESSOR", "OTHER",
] as const;

export const CLAIM_EVIDENCE_CATEGORIES = [
  "AGREEMENT", "RIGHTS_CERTIFICATE", "IDENTITY_AUTHORITY", "PAYMENT_RECORD", "CORRESPONDENCE", "OTHER",
] as const;

export const CLAIM_EVIDENCE_CONTENT_TYPES = new Set([
  "application/pdf", "image/jpeg", "image/png",
]);

export const MAX_CLAIM_EVIDENCE_BYTES = 25 * 1024 * 1024;
export const MAX_CLAIM_EVIDENCE_FILES = 10;

export function isClaimDecision(value: unknown): value is "UNDER_REVIEW" | "NEEDS_INFORMATION" | "REJECTED" | "APPROVED" {
  return typeof value === "string" &&
    ["UNDER_REVIEW", "NEEDS_INFORMATION", "REJECTED", "APPROVED"].includes(value);
}
