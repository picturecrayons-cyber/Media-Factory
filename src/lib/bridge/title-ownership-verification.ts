import { getTitleOwnershipMismatchReasons } from "./title-ownership-reconciliation.ts";

export type OwnershipVerificationInput = {
  profileExists: boolean;
  titleOwnerAccountType: string;
  profileAccountType: string | null;
  titleOwnerOrganizationId: string | null;
  profileOrganizationId: string | null;
  activeOwnerMembership: boolean;
  identityVerified: boolean;
  legalCaseStatus: string | null;
  evidenceSubmitted: boolean;
  reviewed: boolean;
};

export type OwnershipVerification = {
  status: "VERIFIED" | "PENDING" | "ACTION_REQUIRED" | "NOT_VERIFIED";
  mappingStatus: "MATCHED" | "MISMATCH" | "NOT_VERIFIED";
  legalEvidenceStatus: "APPROVED" | "PENDING_REVIEW" | "ACTION_REQUIRED" | "NOT_SUBMITTED";
  evidenceSubmitted: boolean;
  reviewed: boolean;
};

export function classifyOwnershipVerification(input: OwnershipVerificationInput): OwnershipVerification {
  const mismatchReasons = getTitleOwnershipMismatchReasons(input);
  const mappingStatus = mismatchReasons.length
    ? "MISMATCH"
    : input.identityVerified
      ? "MATCHED"
      : "NOT_VERIFIED";
  const legalEvidenceStatus =
    input.legalCaseStatus === "ACTION_REQUIRED" || input.legalCaseStatus === "REJECTED"
      ? "ACTION_REQUIRED"
      : input.legalCaseStatus === "APPROVED" && input.evidenceSubmitted && input.reviewed
        ? "APPROVED"
        : input.legalCaseStatus
          ? "PENDING_REVIEW"
          : "NOT_SUBMITTED";
  const status =
    mappingStatus === "MISMATCH" || legalEvidenceStatus === "ACTION_REQUIRED"
      ? "ACTION_REQUIRED"
      : legalEvidenceStatus === "NOT_SUBMITTED"
        ? "NOT_VERIFIED"
        : mappingStatus !== "MATCHED" || legalEvidenceStatus !== "APPROVED"
          ? "PENDING"
          : "VERIFIED";
  return {
    status,
    mappingStatus,
    legalEvidenceStatus,
    evidenceSubmitted: input.evidenceSubmitted,
    reviewed: input.reviewed,
  };
}
