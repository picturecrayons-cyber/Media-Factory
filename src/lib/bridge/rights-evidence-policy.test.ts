import assert from "node:assert/strict";
import test from "node:test";
import { assessRightsGrantApproval, type RightsEvidenceDocument, type RightsGrantSnapshot } from "./rights-evidence-policy.ts";

const now = new Date("2026-12-14T00:00:00.000Z");
const grant: RightsGrantSnapshot = {
  id: "grant-1", status: "DRAFT", territories: ["WORLDWIDE"], languages: ["Telugu"],
  media: ["CRAYONS_LOOP", "TVOD"], window_start: "2026-11-29T00:00:00.000Z",
  window_end: "2031-11-29T00:00:00.000Z", exclusivity: "NON_EXCLUSIVE",
  evidence: [
    { type: "EXECUTED_DISTRIBUTION_AGREEMENT", documentId: "agreement-doc", agreementReference: "AGR-PRN1947-WW-01" },
    { type: "OWNERSHIP_CHAIN_OF_TITLE", documentId: "ownership-doc", ownershipReference: "OWN-PRN1947-DOC-01" },
    { commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21, exploitationModel: "TVOD", agreementVersion: "signed-v1" } },
  ],
};
const docs: RightsEvidenceDocument[] = [
  { document_id: "agreement-doc", evidence_type: "DISTRIBUTION_AGREEMENT", document_type: "DISTRIBUTION_AGREEMENT", status: "VERIFIED", verified_at: "2026-12-01T00:00:00.000Z", revoked_at: null, legal_review_decision: "ACCEPTED_AS_EVIDENCE", legal_reviewer_user_id: "independent-legal", owner_user_id: "owner", created_by: "uploader" },
  { document_id: "ownership-doc", evidence_type: "OWNERSHIP_CHAIN_OF_TITLE", document_type: "OWNERSHIP_CHAIN_OF_TITLE", status: "VERIFIED", verified_at: "2026-12-01T00:00:00.000Z", revoked_at: null, legal_review_decision: "ACCEPTED_AS_EVIDENCE", legal_reviewer_user_id: "independent-legal", owner_user_id: "owner", created_by: "uploader" },
];

test("accepts a complete, title-language-matched and independently reviewed grant", () => {
  assert.deepEqual(assessRightsGrantApproval({ titleLanguage: "Telugu", grant, documents: docs, siblingGrants: [], now }), { eligible: true, blockers: [] });
});

test("rejects a Malayalam-only grant for a Telugu title", () => {
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant: { ...grant, languages: ["Malayalam"] }, documents: docs, siblingGrants: [], now });
  assert.ok(result.blockers.some((item) => item.includes("language")));
});

test("rejects reference-only agreement and ownership evidence", () => {
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant: { ...grant, evidence: [{ agreementReference: "AGR-PRN1947-WW-01" }, { ownershipReference: "OWN-PRN1947-DOC-01" }, { commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21, exploitationModel: "TVOD", agreementVersion: "v1" } }] }, documents: docs, siblingGrants: [], now });
  assert.ok(result.blockers.some((item) => item.includes("executed agreement")));
  assert.ok(result.blockers.some((item) => item.includes("chain-of-title")));
});

test("rejects unverified, revoked or not independently accepted documents", () => {
  const altered = docs.map((item) => item.document_id === "agreement-doc" ? { ...item, status: "PENDING", revoked_at: "2026-12-13T00:00:00.000Z", legal_review_decision: null } : item);
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant, documents: altered, siblingGrants: [], now });
  assert.ok(result.blockers.some((item) => item.includes("not currently verified")));
  assert.ok(result.blockers.some((item) => item.includes("not been independently accepted")));
});

test("rejects a reviewer who is also the document owner or uploader", () => {
  const altered = docs.map((item) => item.document_id === "agreement-doc" ? { ...item, legal_reviewer_user_id: item.owner_user_id } : item);
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant, documents: altered, siblingGrants: [], now });
  assert.ok(result.blockers.some((item) => item.includes("not independent")));
});

test("rejects missing exploitation model and conflicting revenue splits", () => {
  const altered = { ...grant, evidence: [{ ...grant.evidence?.[0] }, { ...grant.evidence?.[1] }, { commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21, agreementVersion: "v1" } }, { commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "v1" } }] };
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant: altered, documents: docs, siblingGrants: [], now });
  assert.ok(result.blockers.some((item) => item.includes("conflict across")));
});

test("rejects overlapping grants with conflicting commercial terms even when references differ", () => {
  const sibling = { ...grant, id: "grant-2", evidence: [
    { agreementReference: "OTHER-AGREEMENT" },
    { commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "other-v1" } },
  ] };
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant, documents: docs, siblingGrants: [sibling], now });
  assert.ok(result.blockers.some((item) => item.includes("overlapping title/territory")));
});

test("keeps Aha-specific digital rights separate from the Crayons Loop destination", () => {
  const ahaGrant = {
    ...grant, id: "grant-aha", media: ["DIGITAL", "AHA", "TVOD"],
    evidence: [
      { agreementReference: "AHA-AGREEMENT" },
      { commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21, exploitationModel: "TVOD", agreementVersion: "aha-v1" } },
    ],
  };
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant, documents: docs, siblingGrants: [ahaGrant], now });
  assert.deepEqual(result.blockers, []);
});

test("does not treat separate TVOD and SVOD grants as overlapping exploitation rights", () => {
  const sibling = {
    ...grant, id: "grant-svod", media: ["CRAYONS_LOOP", "SVOD"],
    evidence: [
      { agreementReference: "OTHER-AGREEMENT" },
      { commercialTerms: { rightsOwnerSharePct: 70, distributorSharePct: 30, exploitationModel: "SVOD", agreementVersion: "svod-v1" } },
    ],
  };
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant, documents: docs, siblingGrants: [sibling], now });
  assert.deepEqual(result.blockers, []);
});

test("rejects overlapping exclusive grants", () => {
  const sibling = { ...grant, id: "grant-2", exclusivity: "EXCLUSIVE" };
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant, documents: docs, siblingGrants: [sibling], now });
  assert.ok(result.blockers.some((item) => item.includes("overlapping title/territory")));
});

test("rejects reused agreement references across grant records", () => {
  const sibling = { ...grant, id: "grant-2", window_end: "2027-11-29T00:00:00.000Z", evidence: [{ agreementReference: "AGR-PRN1947-WW-01" }] };
  const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant, documents: docs, siblingGrants: [sibling], now });
  assert.ok(result.blockers.some((item) => item.includes("same agreement reference")));
});

test("rejects pending, expired and malformed grant windows", () => {
  for (const window of [{ window_start: null, window_end: null }, { window_start: "2025-01-01T00:00:00.000Z", window_end: "2026-01-01T00:00:00.000Z" }, { window_start: "invalid", window_end: "2030-01-01T00:00:00.000Z" }]) {
    const result = assessRightsGrantApproval({ titleLanguage: "Telugu", grant: { ...grant, ...window }, documents: docs, siblingGrants: [], now });
    assert.ok(result.blockers.some((item) => item.includes("window")));
  }
});
