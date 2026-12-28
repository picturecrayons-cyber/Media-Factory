import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canAssignStudioMembership,
  canMutateTitle,
  canOperateOnTitle,
  canReadAuditLogs,
  canReadTitle,
  canRemoveStudioMembership,
  hasPermission,
  isRestrictedStudioMember,
  type Actor,
} from "./rbac.ts";
import {
  canTransitionOwnerSubmission,
  submissionReceiptReference,
  SUBMISSION_NOT_APPROVAL_COPY,
} from "./submission-receipt.ts";

const studioActor = (membershipRole: Actor["membershipRole"], userId = "member-1"): Actor => ({
  userId, emailVerified: true, accountType: "studio", internalRole: null,
  organizationId: "org-a", membershipRole,
});
const orgTitle = {
  ownerUserId: "owner-1", status: "DRAFT" as const,
  ownerAccountType: "studio" as const, ownerOrganizationId: "org-a",
};
const otherOrgTitle = { ...orgTitle, ownerOrganizationId: "org-b" };

describe("studio membership scoping", () => {
  it("producer/dit/member cannot read or mutate another member's org title", () => {
    for (const role of ["producer", "dit", "member"] as const) {
      const a = studioActor(role);
      assert.equal(isRestrictedStudioMember(a), true);
      assert.equal(canReadTitle(a, orgTitle), false, role);
      assert.equal(canMutateTitle(a, orgTitle, "title.update_own", "title.license"), false, role);
      assert.equal(canOperateOnTitle(a, orgTitle, "title.read_own", "finance.read"), false, role);
      // own title still works (assigned/own proxy until assignment table exists)
      assert.equal(canReadTitle(a, { ...orgTitle, ownerUserId: a.userId }), true, role);
    }
  });

  it("owner/admin keep full studio org access; cross-studio denied for all", () => {
    for (const role of ["owner", "admin"] as const) {
      const a = studioActor(role);
      assert.equal(canReadTitle(a, orgTitle), true, role);
      assert.equal(canReadTitle(a, otherOrgTitle), false, role);
      assert.equal(hasPermission(a, "title.create"), true, role);
    }
    assert.equal(canReadTitle(studioActor("producer"), otherOrgTitle), false);
  });

  it("restricted members lose create/service/finance permissions", () => {
    for (const role of ["producer", "dit", "member"] as const) {
      const a = studioActor(role);
      assert.equal(hasPermission(a, "title.create"), false, role);
      assert.equal(hasPermission(a, "service.order_create"), false, role);
      assert.equal(hasPermission(a, "delivery.read_finance"), false, role);
      assert.equal(hasPermission(a, "title.read_own"), true, role);
    }
  });

  it("cross-creator denial", () => {
    const a: Actor = { userId: "creator-a", emailVerified: true, accountType: "independent_creator", internalRole: null };
    assert.equal(canReadTitle(a, { ownerUserId: "creator-b", status: "DRAFT" }), false);
    assert.equal(canMutateTitle(a, { ownerUserId: "creator-b" }, "title.update_own", "title.license"), false);
  });
});

describe("membership management policy", () => {
  it("admin cannot self-grant owner or grant admin/owner to anyone", () => {
    assert.equal(canAssignStudioMembership("admin", "owner", true), false);
    assert.equal(canAssignStudioMembership("admin", "owner", false), false);
    assert.equal(canAssignStudioMembership("admin", "admin", false), false);
    assert.equal(canAssignStudioMembership("admin", "producer", false), true);
    assert.equal(canAssignStudioMembership("admin", "dit", false), true);
    assert.equal(canAssignStudioMembership("admin", "member", false), true);
  });
  it("owner grants any role except changing self; producer/dit/member grant nothing", () => {
    assert.equal(canAssignStudioMembership("owner", "admin", false), true);
    assert.equal(canAssignStudioMembership("owner", "owner", false), true);
    assert.equal(canAssignStudioMembership("owner", "admin", true), false);
    for (const role of ["producer", "dit", "member"] as const) {
      assert.equal(canAssignStudioMembership(role, "member", false), false);
      assert.equal(canRemoveStudioMembership(role, "member", false), false);
    }
    assert.equal(canRemoveStudioMembership("admin", "owner", false), false);
    assert.equal(canRemoveStudioMembership("owner", "owner", false), true);
  });
});

describe("audit log scope", () => {
  it("admin/super only", () => {
    const mk = (internalRole: Actor["internalRole"]): Actor =>
      ({ userId: "u", emailVerified: true, accountType: "independent_creator", internalRole });
    assert.equal(canReadAuditLogs(mk("admin")), true);
    assert.equal(canReadAuditLogs(mk("super_admin")), true);
    for (const role of ["qc_reviewer", "legal_reviewer", "finance", "viewer"] as const)
      assert.equal(canReadAuditLogs(mk(role)), false, role);
    assert.equal(canReadAuditLogs(mk(null)), false);
  });
});

describe("receipt + owner submission lifecycle", () => {
  it("receipt reference is stable and derived from the title record", () => {
    assert.equal(submissionReceiptReference("abc123def456"), "BR-ABC123DEF4");
    assert.match(SUBMISSION_NOT_APPROVAL_COPY, /not QC, legal or rights approval/);
    assert.match(SUBMISSION_NOT_APPROVAL_COPY, /not Loop publication/);
  });
  it("transitions: draft->submitted->correction->resubmit, accept is terminal", () => {
    assert.equal(canTransitionOwnerSubmission("DRAFT", "SUBMITTED"), true);
    assert.equal(canTransitionOwnerSubmission("DRAFT", "ACCEPTED_INTAKE"), false);
    assert.equal(canTransitionOwnerSubmission("SUBMITTED", "NEEDS_CORRECTION"), true);
    assert.equal(canTransitionOwnerSubmission("SUBMITTED", "ACCEPTED_INTAKE"), true);
    assert.equal(canTransitionOwnerSubmission("NEEDS_CORRECTION", "SUBMITTED"), true);
    assert.equal(canTransitionOwnerSubmission("ACCEPTED_INTAKE", "SUBMITTED"), false);
  });
});

describe("source-level regression guards", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  it("duplicate workflow handler removed from title-licensing", () => {
    const src = read("./title-licensing.ts");
    assert.equal(src.includes("export const getTitleWorkflow"), false);
    assert.equal(src.includes("export const reviewTitleWorkflow"), false);
  });
  it("submit-film is gated creator_studio with receipt + not-approval copy", () => {
    const src = read("../../routes/submit-film.tsx");
    assert.match(src, /RequireBridge allow="creator_studio"/);
    assert.match(src, /Submission receipt/);
    assert.match(src, /SUBMISSION_NOT_APPROVAL_COPY/);
  });
  it("buyer download re-checks buyer visibility; asset keys nulled for non-owner members", () => {
    const src = read("./assets.ts");
    assert.match(src, /assertBuyerPublishable\(title\.id\)/);
    assert.match(src, /key: buyer \|\| nonOwnerMember \? null/);
  });
  it("story success lands on receipt, not title workspace", () => {
    const src = read("../../components/bridge/story-concept-form.tsx");
    assert.match(src, /Submission receipt/);
    assert.equal(src.includes('navigate({ to: "/title/$id"'), false);
  });
});
