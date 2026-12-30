import assert from "node:assert/strict";
import test from "node:test";
import {
  canInvestorReadDeal,
  canTransitionInvestorDeal,
  investorDealStageLabel,
} from "./investor-deal-workflow.ts";

test("investor deal advances only through the explicit commercial sequence", () => {
  const sequence = [
    ["INTEREST_RECEIVED", "DUE_DILIGENCE"],
    ["DUE_DILIGENCE", "PROPOSAL_SUBMITTED"],
    ["PROPOSAL_SUBMITTED", "TERM_SHEET_ISSUED"],
    ["TERM_SHEET_ISSUED", "AGREEMENT_PENDING"],
    ["AGREEMENT_PENDING", "AGREEMENT_EXECUTED"],
    ["AGREEMENT_EXECUTED", "FUNDING_PENDING"],
    ["FUNDING_PENDING", "FUNDED"],
  ] as const;
  for (const [from, to] of sequence) {
    const funding = to === "AGREEMENT_EXECUTED"
      ? { executedAgreementDocumentId: "DOC-SIGNED-001" }
      : to === "FUNDED"
        ? {
            executedAgreementDocumentId: "DOC-SIGNED-001",
            fundingEvidenceReference: "BANK-RECON-001",
            verifiedFundingAmountPaise: 2500000,
            fundingVerifiedBy: "super-admin-1",
          }
        : {};
    assert.equal(canTransitionInvestorDeal({ from, to, note: "Evidence reviewed", ...funding }).allowed, true);
  }
});

test("enquiry cannot jump directly to agreement or funded", () => {
  assert.equal(canTransitionInvestorDeal({
    from: "INTEREST_RECEIVED", to: "AGREEMENT_EXECUTED", note: "Signed",
  }).allowed, false);
  assert.equal(canTransitionInvestorDeal({
    from: "INTEREST_RECEIVED", to: "FUNDED", note: "Paid",
    executedAgreementDocumentId: "DOC-1",
    fundingEvidenceReference: "BANK-1", verifiedFundingAmountPaise: 100,
    fundingVerifiedBy: "admin-1",
  }).allowed, false);
});

test("funding requires executed agreement, evidence reference and reconciled positive amount", () => {
  assert.equal(canTransitionInvestorDeal({
    from: "FUNDING_PENDING", to: "FUNDED", note: "Verified",
  }).allowed, false);
  assert.equal(canTransitionInvestorDeal({
    from: "FUNDING_PENDING", to: "FUNDED", note: "Verified",
    fundingEvidenceReference: "BANK-1", verifiedFundingAmountPaise: 0,
  }).allowed, false);
  assert.equal(canTransitionInvestorDeal({
    from: "FUNDING_PENDING", to: "FUNDED", note: "Verified",
    executedAgreementDocumentId: "DOC-1",
    fundingEvidenceReference: "BANK-1", verifiedFundingAmountPaise: 10000,
    fundingVerifiedBy: "admin-1",
  }).allowed, true);
});

test("terminal states cannot be reopened and every transition needs an audit note", () => {
  assert.equal(canTransitionInvestorDeal({
    from: "FUNDED", to: "DUE_DILIGENCE", note: "Reopen",
  }).allowed, false);
  assert.equal(canTransitionInvestorDeal({
    from: "INTEREST_RECEIVED", to: "DUE_DILIGENCE", note: "  ",
  }).allowed, false);
});

test("investor reads only their own deal and cannot use internal-role access", () => {
  const base = { accountType: "investor", internalRole: null, actorUserId: "investor-1", investorUserId: "investor-1" };
  assert.equal(canInvestorReadDeal(base), true);
  assert.equal(canInvestorReadDeal({ ...base, investorUserId: "investor-2" }), false);
  assert.equal(canInvestorReadDeal({ ...base, internalRole: "super_admin" }), false);
  assert.equal(canInvestorReadDeal({ ...base, accountType: "buyer" }), false);
});

test("investor-facing labels do not imply acceptance before signed agreement or verified funding", () => {
  assert.equal(investorDealStageLabel("INTEREST_RECEIVED"), "Interest received");
  assert.equal(investorDealStageLabel("AGREEMENT_EXECUTED"), "Agreement executed");
  assert.equal(investorDealStageLabel("FUNDED"), "Funding verified");
});
