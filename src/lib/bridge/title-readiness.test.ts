import assert from "node:assert/strict";
import test from "node:test";
import { deriveTitleReadiness } from "./title-readiness.ts";

const complete = {
  qcMatchesCurrentAssets: true,
  activeGrantMatchesTitleLanguage: true,
  territoryScopeVerified: true,
  legalApprovalMatchesGrant: true,
  independentReviewerAssigned: true,
  ownershipDocumentVerified: true,
  executedAgreementVerified: true,
  ownerAcceptedExactLicense: true,
  commercialTermsVerified: true,
  ottPreparationReady: true,
  packagingComplete: true,
  curationApproved: true,
  deliveryReady: true,
  destinationAuthorized: true,
  publicationWindowActive: true,
};

test("all title-specific verified gates are required before READY", () => {
  const result = deriveTitleReadiness(complete);
  assert.deepEqual(result, { qc: "READY", rights: "READY", licensing: "READY", publish: "READY", blockers: [] });
});

test("a grant in another language cannot clear a title", () => {
  const result = deriveTitleReadiness({ ...complete, activeGrantMatchesTitleLanguage: false });
  assert.equal(result.rights, "PENDING");
  assert.equal(result.licensing, "PENDING");
  assert.equal(result.publish, "PENDING");
  assert.ok(result.blockers.includes("Active rights grant in the title's language"));
});

test("a VALID grant without independent legal assignment stays blocked", () => {
  const result = deriveTitleReadiness({ ...complete, independentReviewerAssigned: false });
  assert.equal(result.rights, "PENDING");
  assert.equal(result.publish, "PENDING");
});

test("licensing status cannot replace packaging and destination gates", () => {
  const result = deriveTitleReadiness({ ...complete, packagingComplete: false, destinationAuthorized: false });
  assert.equal(result.licensing, "READY");
  assert.equal(result.publish, "PENDING");
});

test("a grant without direct grant-scoped Legal approval stays blocked", () => {
  const result = deriveTitleReadiness({ ...complete, legalApprovalMatchesGrant: false });
  assert.equal(result.rights, "PENDING");
  assert.equal(result.publish, "PENDING");
});

test("a recorded territory can be non-worldwide when it is title-specific", () => {
  const result = deriveTitleReadiness({ ...complete, territoryScopeVerified: true });
  assert.equal(result.rights, "READY");
});

test("missing verified ownership or executed agreement keeps rights pending", () => {
  const ownership = deriveTitleReadiness({ ...complete, ownershipDocumentVerified: false });
  const agreement = deriveTitleReadiness({ ...complete, executedAgreementVerified: false });
  assert.equal(ownership.rights, "PENDING");
  assert.equal(agreement.rights, "PENDING");
});
