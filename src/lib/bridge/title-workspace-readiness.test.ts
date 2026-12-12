import test from "node:test";
import assert from "node:assert/strict";
import { assessTitleWorkspaceReadiness } from "./title-workspace-readiness.ts";

const base = {
  titleLanguage: "Telugu",
  masterKey: "master-1",
  qc: { status: "PASSED", reviewer_findings: [{ masterKey: "master-1" }] },
  grants: [{
    id: "grant-1", status: "VALID", languages: ["Telugu"], territories: ["WORLDWIDE"],
    window_start: "2026-01-01T00:00:00.000Z", window_end: "2027-01-01T00:00:00.000Z",
    evidence: [{ commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD" } }],
  }],
  documents: [
    { evidence_type: "AGREEMENT", status: "VERIFIED", revoked_at: null, legal_review_decision: "ACCEPTED_AS_EVIDENCE" },
    { evidence_type: "OWNERSHIP_CHAIN_OF_TITLE", status: "VERIFIED", revoked_at: null, legal_review_decision: "ACCEPTED_AS_EVIDENCE" },
  ],
  legalStatus: "APPROVED",
  licenses: [{ status: "APPROVED", rights_grant_id: "grant-1", owner_accepted_at: "2026-12-01T00:00:00.000Z" }],
  publicationActive: true,
  now: Date.parse("2026-12-13T00:00:00.000Z"),
  qcReviewerVerified: true,
  independentLegalReviewerVerified: true,
  verifiedSuperAdminApproval: true,
};

test("lifecycle is not an input to readiness; valid complete evidence may pass", () => {
  const result = assessTitleWorkspaceReadiness(base);
  assert.deepEqual(result, { qc: "PASS", rights: "PASS", licensing: "PASS", publish: "PASS", reasons: [] });
});

test("Telugu title with Malayalam grant is blocked", () => {
  const result = assessTitleWorkspaceReadiness({ ...base, grants: [{ ...base.grants[0], languages: ["Malayalam"] }] });
  assert.equal(result.rights, "BLOCKED");
  assert.equal(result.publish, "BLOCKED");
});

test("79:21 grant terms are blocked", () => {
  const result = assessTitleWorkspaceReadiness({ ...base, grants: [{ ...base.grants[0], evidence: [{ commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21 } }] }] });
  assert.equal(result.rights, "BLOCKED");
});

test("missing agreement or ownership evidence blocks rights", () => {
  const result = assessTitleWorkspaceReadiness({ ...base, documents: [] });
  assert.equal(result.rights, "BLOCKED");
});

test("missing independent reviewer identity never produces READY", () => {
  const result = assessTitleWorkspaceReadiness({ ...base, independentLegalReviewerVerified: false });
  assert.equal(result.rights, "NOT VERIFIED");
  assert.equal(result.licensing, "NOT VERIFIED");
  assert.equal(result.publish, "NOT VERIFIED");
});

test("loading or assessment failure is NOT VERIFIED, never PASS", () => {
  const result = assessTitleWorkspaceReadiness({ ...base, error: true });
  assert.equal(result.qc, "NOT VERIFIED");
  assert.equal(result.publish, "NOT VERIFIED");
});

test("duplicate or conflicting grants fail closed", () => {
  const result = assessTitleWorkspaceReadiness({ ...base, grants: [...base.grants, { ...base.grants[0], id: "grant-2" }] });
  assert.equal(result.rights, "BLOCKED");
});

test("missing verified Super Admin final approval keeps rights and downstream gates NOT VERIFIED", () => {
  const result = assessTitleWorkspaceReadiness({ ...base, verifiedSuperAdminApproval: false });
  assert.equal(result.rights, "NOT VERIFIED");
  assert.equal(result.licensing, "NOT VERIFIED");
  assert.equal(result.publish, "NOT VERIFIED");
});

test("QC decision without a verified QC reviewer identity is NOT VERIFIED", () => {
  const result = assessTitleWorkspaceReadiness({ ...base, qcReviewerVerified: false });
  assert.equal(result.qc, "NOT VERIFIED");
});
