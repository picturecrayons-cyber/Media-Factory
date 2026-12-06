import { describe, expect, test } from "vitest";
import { hasVerifiedPublicationEvidence } from "./loop-publication";

describe("hasVerifiedPublicationEvidence", () => {
  test("blocks owner assertions and unverified agreement references", () => {
    expect(hasVerifiedPublicationEvidence({
      evidence: [{ type: "FIRST_PARTY_OWNER_DECLARATION", verificationStatus: "PENDING_LEGAL_REVIEW" }],
      legalApprovalExists: true,
    })).toBe(false);
    expect(hasVerifiedPublicationEvidence({
      evidence: [{ type: "RIGHTS_AGREEMENT", agreementReference: "AGR-123" }],
      legalApprovalExists: true,
    })).toBe(false);
  });

  test("requires verified document and approved legal case together", () => {
    const evidence = [{
      type: "SIGNED_DISTRIBUTION_AGREEMENT",
      verificationStatus: "VERIFIED",
      documentId: "private-document-123",
      verifiedBy: "verified-legal-reviewer",
    }];
    expect(hasVerifiedPublicationEvidence({ evidence, legalApprovalExists: false })).toBe(false);
    expect(hasVerifiedPublicationEvidence({ evidence, legalApprovalExists: true })).toBe(true);
  });

  test("blocks malformed evidence", () => {
    expect(hasVerifiedPublicationEvidence({ evidence: null, legalApprovalExists: true })).toBe(false);
    expect(hasVerifiedPublicationEvidence({ evidence: ["VERIFIED"], legalApprovalExists: true })).toBe(false);
  });
});
