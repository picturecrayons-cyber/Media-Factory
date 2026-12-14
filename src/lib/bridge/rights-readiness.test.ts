import assert from "node:assert/strict";
import test from "node:test";
import { assessRightsReadiness, type RightsAssessmentGrant } from "./rights-readiness.ts";

const title = { id: "f15e0a5385aaf8365f6ad730de747da0", language: "Telugu" };
const grant = (overrides: Partial<RightsAssessmentGrant> = {}): RightsAssessmentGrant => ({
  id: "grant-1", status: "VALID", territories: ["WORLDWIDE"], languages: ["Telugu"],
  window_start: "2026-01-01T00:00:00.000Z", window_end: "2030-01-01T00:00:00.000Z",
  exclusivity: "NON_EXCLUSIVE",
  evidence: [
    { documentId: "agreement-1", agreementReference: "agreement-1", type: "EXECUTED_DISTRIBUTION_AGREEMENT", verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING" },
    { documentId: "ownership-1", ownershipReference: "ownership-1", type: "OWNERSHIP_CHAIN_OF_TITLE" },
    { commercialTerms: {
    rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "v1",
  }}],
  ...overrides,
});
const documents = [
  { document_id: "agreement-1", evidence_type: "EXECUTED_DISTRIBUTION_AGREEMENT", document_type: "EXECUTED_DISTRIBUTION_AGREEMENT", status: "VERIFIED", verified_at: "2026-01-01T00:00:00.000Z", revoked_at: null, legal_review_decision: "ACCEPTED_AS_EVIDENCE", legal_review_source_kind: "creator_document" },
  { document_id: "ownership-1", evidence_type: "OWNERSHIP_CHAIN_OF_TITLE", document_type: "OWNERSHIP_CHAIN_OF_TITLE", status: "VERIFIED", verified_at: "2026-01-01T00:00:00.000Z", revoked_at: null, legal_review_decision: "ACCEPTED_AS_EVIDENCE", legal_review_source_kind: "creator_document" },
];
const licenses = [{
  id: "license-1", rights_grant_id: "grant-1", status: "APPROVED", agreement_document_id: "agreement-1",
  owner_accepted_at: "2026-01-01T00:00:00.000Z", approved_at: "2026-01-02T00:00:00.000Z", approved_by: "legal",
  approved_rights_model: "DIGITAL_NON_EXCLUSIVE", approved_term_type: "FIXED_TERM",
  approved_third_party_distribution_policy: "BRIDGE_APPROVAL_REQUIRED",
  agreement_version: "v1", rights_owner_share_percent: 80, distributor_share_percent: 20,
  effective_at: "2026-01-01T00:00:00.000Z", expires_at: "2030-01-01T00:00:00.000Z",
}];
const legal = {
  status: "APPROVED",
  evidence: [{ grantId: "grant-1" }],
  reviewer_role: "legal_reviewer",
  reviewer_email_verified: true,
};
const assess = (overrides: Partial<Parameters<typeof assessRightsReadiness>[0]> = {}) =>
  assessRightsReadiness({ title, grants: [grant()], documents, licenses, legal, now: new Date("2027-01-01T00:00:00.000Z"), ...overrides });

test("one shared assessment accepts complete, title-matched evidence only", () => {
  assert.equal(assess().ready, true);
});
test("Telugu title cannot inherit Malayalam grant language", () => {
  assert.equal(assess({ grants: [grant({ languages: ["Malayalam"] })] }).ready, false);
});
test("missing accepted ownership or agreement evidence remains pending", () => {
  assert.equal(assess({ documents: documents.map((doc) => ({ ...doc, legal_review_decision: "PENDING" })) }).status, "PENDING");
});
test("evidence verification remains separate from legal reviewer approval", () => {
  const result = assess({ legal: null });
  assert.equal(result.evidenceVerified, true);
  assert.equal(result.reviewerApproved, false);
  assert.equal(result.ready, false);
});
test("verified evidence does not substitute for recorded owner consent", () => {
  const result = assess({ licenses: [{ ...licenses[0], owner_accepted_at: null }] });
  assert.equal(result.evidenceVerified, true);
  assert.equal(result.reviewerApproved, true);
  const superAdminDecision = assess({
    legal: { status: "APPROVED", evidence: [{ grantId: "grant-1" }], reviewer_role: "super_admin", reviewer_email_verified: true },
  });
  assert.equal(superAdminDecision.reviewerApproved, false);
  assert.equal(superAdminDecision.ready, false);
  assert.equal(result.ownerAccepted, false);
  assert.equal(result.ready, false);
});
test("owner consent does not substitute for independent licence approval", () => {
  const result = assess({ licenses: [{ ...licenses[0], status: "OWNER_ACCEPTED", approved_at: null, approved_by: null }] });
  assert.equal(result.ownerAccepted, true);
  assert.equal(result.evidenceVerified, true);
  assert.equal(result.ready, false);
});
test("79:21 cannot satisfy the required 80:20 Loop split", () => {
  const nonStandard = grant({ evidence: [{
    commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21, exploitationModel: "TVOD", agreementVersion: "v1" },
  }]});
  const result = assess({ grants: [nonStandard] });
  assert.equal(result.ready, false);
  assert.match(result.reasons.join(" "), /exactly 80% rights holder \/ 20% Loop/i);
});
test("non-TVOD exploitation cannot satisfy the Loop rights gate", () => {
  const nonTvod = grant({ evidence: [{
    commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "SVOD", agreementVersion: "v1" },
  }]});
  const result = assess({ grants: [nonTvod] });
  assert.equal(result.ready, false);
  assert.match(result.reasons.join(" "), /must be TVOD/i);
});
test("conflicting commercial terms block readiness", () => {
  const conflicted = grant({ evidence: [
    { commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21, exploitationModel: "TVOD", agreementVersion: "v1" } },
    { type: "CONFLICT", note: "Unresolved 80:20 vs 79:21 conflict" },
    { commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "v1" } },
  ]});
  assert.equal(assess({ grants: [conflicted] }).ready, false);
});
test("Jananam draft grant and Malayalakkara missing grant remain pending", () => {
  assert.equal(assess({ title: { id: "cb8c141dc72d727a53a4f35d8851e100", language: "Malayalam" }, grants: [grant({ status: "DRAFT" })] }).status, "PENDING");
  assert.equal(assess({ title: { id: "858f0ec5a11bc9acd2e9c20266541a3a", language: "Malayalam" }, grants: [] }).status, "PENDING");
});
test("Pranayam 1947 Telugu remains blocked despite APPROVED review and recorded Malayalam grant", () => {
  const grantId = "ddc77dd8-10a6-46a7-9e94-4feaf48a2a42";
  const result = assessRightsReadiness({
    title: { id: "f15e0a5385aaf8365f6ad730de747da0", language: "Telugu" },
    grants: [grant({
      id: grantId,
      languages: ["Malayalam"],
      window_start: "2026-11-28T23:48:00.000Z",
      window_end: "2031-11-28T23:48:00.000Z",
      evidence: [
        { agreementReference: "AGR-PRN1947-WW-01", ownershipReference: "OWN-PRN1947-DOC-01",
          commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21, exploitationModel: "TVOD", agreementVersion: "recorded-version" } },
        { type: "EVIDENCE_CONFLICT", note: "Unresolved conflict: 79:21 and 80:20 terms disagree." },
      ],
    })],
    documents: [],
    licenses: [],
    legal: { status: "APPROVED", evidence: [{ grantId }], reviewer_role: "legal_reviewer", reviewer_email_verified: true },
    now: new Date("2026-12-12T00:00:00.000Z"),
  });
  assert.equal(result.ready, false);
  assert.equal(result.reviewerApproved, true);
  assert.equal(result.evidenceVerified, false);
});
test("conflicting DRAFT grant versions cannot be ignored when a VALID grant exists", () => {
  const valid = grant({
    id: "valid-79-21",
    evidence: [{ commercialTerms: {
      rightsOwnerSharePct: 79, distributorSharePct: 21, exploitationModel: "TVOD", agreementVersion: "v1",
    }}],
  });
  const draft = grant({
    id: "draft-80-20",
    status: "DRAFT",
    window_end: "2027-01-01T00:00:00.000Z",
    evidence: [{ commercialTerms: {
      rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "v2",
    }}],
  });
  const result = assess({ grants: [valid, draft] });
  assert.equal(result.ready, false);
  assert.match(result.reasons.join(" "), /unresolved conflict/i);
});
test("invalid or expired dates fail closed", () => {
  assert.equal(assess({ grants: [grant({ window_end: null })] }).ready, false);
});
