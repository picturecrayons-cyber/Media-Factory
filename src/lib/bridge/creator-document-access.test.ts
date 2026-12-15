import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canReadCreatorDocument } from "./creator-document-access.ts";
import type { Actor } from "./rbac.ts";

const actor = (
  userId: string,
  accountType: Actor["accountType"],
  internalRole: Actor["internalRole"] = null,
  organizationId: string | null = null,
): Actor => ({ userId, accountType, internalRole, organizationId, emailVerified: true });

const jananam = {
  ownerUserId: "studio-owner",
  ownerAccountType: "studio" as const,
  ownerOrganizationId: "org-1",
  status: "RIGHTS_REVIEW" as const,
};
const evidence = {
  ownerUserId: "studio-owner",
  ownerAccountType: "studio" as const,
  ownerOrganizationId: "org-1",
};

describe("Creator Document download access policy", () => {
  it("allows the verified title owner to read their linked evidence", () => {
    assert.equal(canReadCreatorDocument(actor("studio-owner", "studio", null, "org-1"), jananam, evidence), true);
  });

  it("allows an active same-organization Studio collaborator with title read access", () => {
    assert.equal(canReadCreatorDocument(actor("studio-member", "studio", null, "org-1"), jananam, evidence), true);
  });

  it("denies a Studio user from another organization", () => {
    assert.equal(canReadCreatorDocument(actor("other-studio", "studio", null, "org-2"), jananam, evidence), false);
  });

  it("allows Legal Reviewer and Super Admin legal-review access", () => {
    assert.equal(canReadCreatorDocument(actor("legal", "independent_creator", "legal_reviewer"), jananam, evidence), true);
    assert.equal(canReadCreatorDocument(actor("super", "independent_creator", "super_admin"), jananam, evidence), true);
  });

  it("denies QC Reviewer, viewer, and finance roles", () => {
    assert.equal(canReadCreatorDocument(actor("qc", "independent_creator", "qc_reviewer"), jananam, evidence), false);
    assert.equal(canReadCreatorDocument(actor("viewer", "independent_creator", "viewer"), jananam, evidence), false);
    assert.equal(canReadCreatorDocument(actor("finance", "independent_creator", "finance"), jananam, evidence), false);
  });

  it("denies unverified actors and documents belonging to a different title owner", () => {
    assert.equal(canReadCreatorDocument({ ...actor("studio-owner", "studio", null, "org-1"), emailVerified: false }, jananam, evidence), false);
    assert.equal(canReadCreatorDocument(actor("studio-owner", "studio", null, "org-1"), jananam, {
      ...evidence,
      ownerUserId: "unrelated-owner",
      ownerOrganizationId: "org-2",
    }), false);
  });
});
