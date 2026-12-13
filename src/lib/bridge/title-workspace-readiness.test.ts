import test from "node:test";
import assert from "node:assert/strict";
import { assessTitleWorkspaceReadiness, JANANAM_TVOD_TITLE_ID } from "./title-workspace-readiness.ts";

const base = {
  titleId: "f15e0a5385aaf8365f6ad730de747da0",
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

test("Jananam alone requires the special 80:20 TVOD terms", () => {
  const jananam = assessTitleWorkspaceReadiness({
    ...base,
    titleId: JANANAM_TVOD_TITLE_ID,
    titleLanguage: "Malayalam",
    grants: [{ ...base.grants[0], languages: ["Malayalam"], evidence: [{ commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21, exploitationModel: "TVOD" } }] }],
  });
  assert.equal(jananam.rights, "BLOCKED");
  assert.ok(jananam.reasons.some((reason) => reason.includes("Jananam-specific")));

  for (const titleId of ["f15e0a5385aaf8365f6ad730de747da0", "858f0ec5a11bc9acd2e9c20266541a3a"]) {
    const unrelated = assessTitleWorkspaceReadiness({
      ...base,
      titleId,
      grants: [{ ...base.grants[0], evidence: [{ commercialTerms: { rightsOwnerSharePct: 70, distributorSharePct: 30, exploitationModel: "TVOD" } }] }],
    });
    assert.equal(unrelated.rights, "PASS");
    assert.equal(unrelated.publish, "PASS");
    assert.ok(!unrelated.reasons.some((reason) => reason.includes("80:20")));
  }
});

test("unrelated titles still require their own complete commercial terms", () => {
  const result = assessTitleWorkspaceReadiness({
    ...base,
    grants: [{ ...base.grants[0], evidence: [] }],
  });
  assert.equal(result.rights, "BLOCKED");
  assert.ok(result.reasons.some((reason) => reason.includes("own executed-agreement commercial terms")));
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
