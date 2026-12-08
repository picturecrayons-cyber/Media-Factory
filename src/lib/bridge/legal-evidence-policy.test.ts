import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canAssignLegalReviewer,
  canRetrieveLegalEvidence,
  canReviewLegalEvidence,
  hasLegalEvidenceConflict,
} from "./legal-evidence-policy.ts";

const title = { ownerUserId: "studio-owner", ownerOrganizationId: "org-owned" };
const reviewer = {
  userId: "external-legal",
  emailVerified: true,
  internalRole: "legal_reviewer" as const,
  organizationId: "external-law-firm",
};
const ownerReviewer = { ...reviewer, userId: "studio-owner", organizationId: "org-owned" };
const sameOrgReviewer = { ...reviewer, organizationId: "org-owned" };
const superAdmin = {
  userId: "platform-admin",
  emailVerified: true,
  internalRole: "super_admin" as const,
  organizationId: null,
};

describe("internal legal evidence access policy", () => {
  it("permits retrieval only to an assigned independent Legal Reviewer or conflict-free Super Admin", () => {
    assert.equal(canRetrieveLegalEvidence(reviewer, title, true), true);
    assert.equal(canRetrieveLegalEvidence(reviewer, title, false), false);
    assert.equal(canRetrieveLegalEvidence(superAdmin, title, false), true);
    assert.equal(canRetrieveLegalEvidence({ ...superAdmin, organizationId: "org-owned" }, title, false), false);
  });

  it("blocks Creator/Studio ownership, same-organization access, Buyer, Investor, Admin, QC and Viewer", () => {
    assert.equal(hasLegalEvidenceConflict(ownerReviewer, title), true);
    assert.equal(hasLegalEvidenceConflict(sameOrgReviewer, title), true);
    assert.equal(canRetrieveLegalEvidence(ownerReviewer, title, true), false);
    assert.equal(canRetrieveLegalEvidence(sameOrgReviewer, title, true), false);
    for (const role of ["admin", "qc_reviewer", "viewer", null] as const) {
      assert.equal(canRetrieveLegalEvidence({
        userId: "other-user",
        emailVerified: true,
        internalRole: role,
        organizationId: null,
      }, title, true), false);
    }
  });

  it("allows evidence decisions only to the assigned conflict-free Legal Reviewer", () => {
    assert.equal(canReviewLegalEvidence(reviewer, title, true), true);
    assert.equal(canReviewLegalEvidence(reviewer, title, false), false);
    assert.equal(canReviewLegalEvidence(superAdmin, title, true), false);
    assert.equal(canReviewLegalEvidence(sameOrgReviewer, title, true), false);
    assert.equal(canReviewLegalEvidence({ ...reviewer, emailVerified: false }, title, true), false);
  });

  it("allows assignment only by a conflict-free Super Admin to a verified independent Legal Reviewer", () => {
    assert.equal(canAssignLegalReviewer(superAdmin, title, reviewer), true);
    assert.equal(canAssignLegalReviewer({ ...superAdmin, organizationId: "org-owned" }, title, reviewer), false);
    assert.equal(canAssignLegalReviewer(superAdmin, title, sameOrgReviewer), false);
    assert.equal(canAssignLegalReviewer(superAdmin, title, ownerReviewer), false);
    assert.equal(canAssignLegalReviewer(superAdmin, title, { ...reviewer, emailVerified: false }), false);
    assert.equal(canAssignLegalReviewer(superAdmin, title, { ...reviewer, internalRole: "admin" }), false);
  });
});
