import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertPermission, canAccessAdminWorkstations, canAccessDashboard, canAccessTitleWorkspace, canCreateTitle, canGrantInternalRole, canMutateTitle, canOperateOnTitle, canReadTitle, canReadLegalReviewData, canReadQcReviewData, canUploadTitleAssets, isValidInternalRoleAssignment, hasPermission, hasStaffPermission, permissionForTransition, workspaceHome } from "./rbac.ts";
import type { Actor } from "./rbac.ts";
import { PERMISSIONS } from "./types.ts";

const actor = (
  userId: string,
  accountType: Actor["accountType"],
  internalRole: Actor["internalRole"] = null,
  emailVerified = true,
  studioMembershipRole?: Actor["studioMembershipRole"],
): Actor => ({ userId, emailVerified, accountType, internalRole, studioMembershipRole });
const creator = (verified = true) => actor("creator-a", "independent_creator", null, verified);
const studio = (): Actor => ({ ...actor("studio-a", "studio", null, true, "owner"), organizationId: "studio-org-a" });
const buyer = () => actor("buyer-a", "buyer");
const investor = () => actor("investor-a", "investor");
const admin = () => actor("admin-a", "independent_creator", "admin");
const superAdmin = () => actor("super-a", "independent_creator", "super_admin");
const viewer = () => actor("viewer-a", "independent_creator", "viewer");
const qc = actor("qc1", "independent_creator", "qc_reviewer");
const legal = actor("legal1", "independent_creator", "legal_reviewer");
const licensing = actor("licensing1", "independent_creator", "licensing_manager");
const finance = actor("finance1", "independent_creator", "finance");

describe("PRD authorization matrix", () => {
  it("fails closed until email is verified", () => {
    assert.equal(hasPermission(creator(false), "title.create"), false);
    assert.throws(() => assertPermission(creator(false), "title.create"), /Email verification/);
  });

  it("creator and studio can manage only their own private titles", () => {
    for (const owner of [creator(), studio()]) {
      assert.equal(hasPermission(owner, "title.create"), true);
      assert.equal(hasPermission(owner, "asset.sign_upload"), true);
      assert.equal(canReadTitle(owner, owner.accountType === "studio"
        ? { ownerUserId: owner.userId, ownerAccountType: "studio", ownerOrganizationId: owner.organizationId, status: "DRAFT" }
        : { ownerUserId: owner.userId, ownerAccountType: "independent_creator", status: "DRAFT" }), true);
      assert.equal(canReadTitle(owner, { ownerUserId: "other-org-user", status: "DRAFT" }), false);
      assert.equal(
        canReadTitle(owner, { ownerUserId: "other-org-user", status: "LIVE_FOR_BUYERS" }),
        false,
      );
      assert.equal(hasPermission(owner, "title.qc_review"), false);
      assert.equal(hasPermission(owner, "title.license"), false);
    }
  });

  it("buyer sees buyer-visible catalog but cannot create, upload, QC, license, or administer", () => {
    const b = buyer();
    assert.equal(canReadTitle(b, { ownerUserId: "creator-a", status: "DRAFT" }), false);
    assert.equal(canReadTitle(b, { ownerUserId: "creator-a", status: "LIVE_FOR_BUYERS" }), true);
    for (const permission of [
      "title.create",
      "asset.sign_upload",
      "title.qc_review",
      "title.license",
      "users.invite_internal",
    ] as const) {
      assert.equal(hasPermission(b, permission), false);
    }
    assert.equal(hasPermission(b, "payment.create_order"), true);
  });

  it("internal Reviewer Workspaces are role-scoped and never overlap with Buyer permissions", () => {
    assert.equal(canReadTitle(qc, { ownerUserId: "creator-a", status: "QC_REVIEW" }), true);
    assert.equal(canReadTitle(qc, { ownerUserId: "creator-a", status: "RIGHTS_REVIEW" }), true); // metadata/history only; queue and evidence remain role-scoped
    assert.equal(canReadTitle(legal, { ownerUserId: "creator-a", status: "RIGHTS_REVIEW" }), true);
    assert.equal(canReadTitle(legal, { ownerUserId: "creator-a", status: "QC_REVIEW" }), true); // metadata/history only; QC findings remain redacted
    assert.equal(canReadQcReviewData(qc), true);
    assert.equal(canReadLegalReviewData(qc), false);
    assert.equal(canReadLegalReviewData(legal), true);
    assert.equal(canReadQcReviewData(legal), false);
    assert.equal(canReadQcReviewData(licensing), false);
    assert.equal(canReadLegalReviewData(licensing), false);
    assert.equal(hasPermission(licensing, "title.commercial_review"), true);
    assert.equal(hasPermission(licensing, "title.qc_review"), false);
    assert.equal(hasPermission(licensing, "title.rights_review"), false);
    assert.equal(hasPermission(licensing, "title.license"), false);
    assert.equal(canReadTitle(licensing, { ownerUserId: "creator-a", status: "LICENSING_READY" }), true);
    assert.equal(canReadTitle(licensing, { ownerUserId: "creator-a", status: "QC_REVIEW" }), false);
    assert.equal(canReadTitle(buyer(), { ownerUserId: "creator-a", status: "QC_REVIEW" }), false);
    assert.equal(hasPermission(buyer(), "title.commercial_review"), false);
    assert.equal(workspaceHome(licensing), "/internal?desk=reviewers");
  });

  it("admin receives only explicit staff permissions, not account-type mutation powers", () => {
    const a = admin();
    assert.equal(hasPermission(a, "title.read_catalog"), true);
    assert.equal(hasPermission(a, "title.qc_review"), false);
    assert.equal(hasPermission(a, "title.rights_review"), false);
    assert.equal(hasPermission(a, "users.invite_internal"), true);
    assert.equal(hasPermission(a, "title.create"), false);
    assert.equal(hasPermission(a, "title.update_own"), false);
    assert.equal(hasPermission(a, "title.advance_upload"), false);
    assert.equal(hasPermission(a, "asset.sign_upload"), false);
    assert.equal(canReadTitle(a, { ownerUserId: "other-org-user", status: "DRAFT" }), true);
    assert.equal(hasPermission(viewer(), "asset.sign_download"), false);
  });

  it("mixed account/staff roles never regain owner mutations through ownership alone", () => {
    const owned = { ownerUserId: "admin-a" };
    assert.equal(canOperateOnTitle(admin(), owned, "asset.sign_upload"), false);
    assert.equal(canMutateTitle(admin(), owned, "title.update_own", "title.license"), true);
    assert.equal(
      canOperateOnTitle(viewer(), { ownerUserId: "viewer-a" }, "title.advance_upload"),
      false,
    );
    assert.equal(
      canMutateTitle(viewer(), { ownerUserId: "viewer-a" }, "title.update_own", "title.license"),
      false,
    );
  });

  it("cross-title and direct-operation checks require explicit staff permissions", () => {
    const foreign = { ownerUserId: "creator-b" };
    assert.equal(canOperateOnTitle(creator(), foreign, "asset.sign_upload"), false);
    assert.equal(canOperateOnTitle(qc, foreign, "asset.sign_upload"), false);
    assert.equal(canMutateTitle(qc, foreign, "title.update_own", "title.qc_review"), true);
    assert.equal(canMutateTitle(viewer(), foreign, "title.update_own", "title.qc_review"), false);
  });

  it("Super Admin receives every registered permission while remaining email-verified", () => {
    const privileged = superAdmin();
    for (const permission of PERMISSIONS) {
      assert.equal(hasPermission(privileged, permission), true, `missing ${permission}`);
    }
    const unverified = actor("unverified-super", "independent_creator", "super_admin", false);
    for (const permission of PERMISSIONS) {
      assert.equal(hasPermission(unverified, permission), false, `unverified received ${permission}`);
    }
  });

  it("super admin can create canonical Bridge titles and use explicit internal upload powers", () => {
    const a = superAdmin();
    assert.equal(hasPermission(a, "title.create"), true);
    assert.equal(hasPermission(a, "asset.sign_upload"), true);
    assert.equal(hasPermission(a, "users.invite_internal"), true);
    assert.equal(hasPermission(a, "title.license"), true);
  });

  it("viewer, reviewer and finance roles cannot inherit creator mutation powers from account type", () => {
    for (const role of ["viewer", "qc_reviewer", "legal_reviewer", "licensing_manager", "finance"] as const) {
      const mixed = actor(`mixed-${role}`, "independent_creator", role);
      for (const permission of ["title.create", "title.update_own", "title.advance_upload", "asset.sign_upload"] as const) {
        assert.equal(hasPermission(mixed, permission), false, `${role} unexpectedly received ${permission}`);
      }
    }
  });

  it("ordinary admins cannot grant super admin while super admin has an explicit grant matrix", () => {
    assert.equal(canGrantInternalRole(admin(), "viewer"), true);
    assert.equal(canGrantInternalRole(admin(), "admin"), true);
    assert.equal(canGrantInternalRole(admin(), "super_admin"), false);
    assert.equal(canGrantInternalRole(superAdmin(), "super_admin"), true);
    assert.equal(canGrantInternalRole(qc, "viewer"), false);
    assert.equal(canGrantInternalRole(actor("unverified", "independent_creator", "admin", false), "viewer"), false);
  });

  it("cross-title staff capability must come from an explicit staff permission", () => {
    assert.equal(hasStaffPermission(actor("viewer-a", "independent_creator", "viewer"), "asset.sign_upload"), false);
    assert.equal(hasStaffPermission(admin(), "asset.sign_upload"), false);
    assert.equal(hasStaffPermission(superAdmin(), "asset.sign_upload"), true);
  });

  it("signed asset permissions are role scoped", () => {
    assert.equal(hasPermission(creator(), "asset.sign_upload"), true);
    assert.equal(hasPermission(studio(), "asset.sign_upload"), true);
    assert.equal(hasPermission(buyer(), "asset.sign_upload"), false);
    assert.equal(hasPermission(buyer(), "asset.sign_download"), true);
    assert.equal(hasPermission(qc, "asset.sign_download"), true);
    assert.equal(hasPermission(viewer(), "asset.sign_download"), false);
  });

  it("maps lifecycle steps to separated duties and withholds LICENSED", () => {
    assert.equal(permissionForTransition("DRAFT", "UPLOADING"), "title.advance_upload");
    assert.equal(permissionForTransition("QC_REVIEW", "RIGHTS_REVIEW"), "title.qc_review");
    assert.equal(
      permissionForTransition("RIGHTS_REVIEW", "LICENSING_READY"),
      "title.rights_review",
    );
    assert.equal(permissionForTransition("IN_NEGOTIATION", "LICENSED"), null);
  });

  it("restricts broad Admin Workstations payloads to verified Admin and Super Admin roles", () => {
    assert.equal(canAccessAdminWorkstations(admin()), true);
    assert.equal(canAccessAdminWorkstations(superAdmin()), true);
    assert.equal(canAccessAdminWorkstations(qc), false);
    assert.equal(canAccessAdminWorkstations(legal), false);
    assert.equal(canAccessAdminWorkstations(finance), false);
    assert.equal(canAccessAdminWorkstations(viewer()), false);
    assert.equal(canAccessAdminWorkstations(buyer()), false);
    assert.equal(canAccessAdminWorkstations(actor("unverified-admin", "independent_creator", "admin", false)), false);
  });

  it("reserves dashboard and super-admin grants for verified super admins", () => {
    assert.equal(canAccessDashboard(superAdmin()), true);
    assert.equal(canAccessDashboard(admin()), false);
    assert.equal(canAccessDashboard(qc), false);
    assert.equal(canAccessDashboard(legal), false);
    assert.equal(canAccessDashboard(finance), false);
    assert.equal(canAccessDashboard(viewer()), false);
    assert.equal(canGrantInternalRole(admin(), "viewer"), true);
    assert.equal(canGrantInternalRole(admin(), "super_admin"), false);
    assert.equal(canGrantInternalRole(superAdmin(), "super_admin"), true);
    assert.equal(
      canAccessDashboard(actor("super-u", "independent_creator", "super_admin", false)),
      false,
    );
    assert.equal(
      canGrantInternalRole(actor("admin-a", "independent_creator", "admin", false), "viewer"),
      false,
    );
  });

  it("restricts the shared title workspace to creators, studios, and catalog-authorized staff", () => {
    assert.equal(canAccessTitleWorkspace(creator()), true);
    assert.equal(canAccessTitleWorkspace(studio()), true);
    assert.equal(canAccessTitleWorkspace(buyer()), false);
    assert.equal(canAccessTitleWorkspace(investor()), false);
    assert.equal(canAccessTitleWorkspace(viewer()), true);
    assert.equal(canAccessTitleWorkspace(actor("unverified", "studio", null, false)), false);
  });

  it("requires a resolved active Studio organization membership before creating titles", () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const studioOwner: Actor = { ...actor("studio-owner", "studio", null, true, "owner"), organizationId: orgId };
    const studioAdmin: Actor = { ...actor("studio-admin", "studio", null, true, "admin"), organizationId: orgId };
    const studioProducer: Actor = { ...actor("studio-producer", "studio", null, true, "producer"), organizationId: orgId };
    const studioMember: Actor = { ...actor("studio-member", "studio", null, true, "member"), organizationId: orgId };
    const studioDit: Actor = { ...actor("studio-dit", "studio", null, true, "dit"), organizationId: orgId };
    assert.equal(canCreateTitle(studioOwner), true);
    assert.equal(canCreateTitle(studioAdmin), true);
    assert.equal(canCreateTitle(studioProducer), true);
    assert.equal(canCreateTitle(studioMember), false);
    assert.equal(canCreateTitle(studioDit), false);
    assert.equal(canCreateTitle({ ...studioOwner, organizationId: null }), false);
    assert.equal(canCreateTitle({ ...studioOwner, emailVerified: false }), false);
    assert.equal(canCreateTitle(creator()), true);
  });

  it("shares title access only with verified Studio accounts in the same Studio organization", () => {
    const member: Actor = {
      ...actor("studio-member", "studio", null, true, "admin"),
      organizationId: "11111111-1111-4111-8111-111111111111",
    };
    const sameOrgTitle = {
      ownerUserId: "studio-owner",
      ownerAccountType: "studio" as const,
      ownerOrganizationId: "11111111-1111-4111-8111-111111111111",
      status: "DRAFT" as const,
    };
    const otherOrgTitle = {
      ...sameOrgTitle,
      ownerOrganizationId: "22222222-2222-4222-8222-222222222222",
    };
    const creatorOwnedSameName = {
      ...sameOrgTitle,
      ownerAccountType: "independent_creator" as const,
    };
    assert.equal(canReadTitle(member, sameOrgTitle), true);
    assert.equal(canMutateTitle(member, sameOrgTitle, "title.update_own", "title.license"), true);
    assert.equal(canOperateOnTitle(member, sameOrgTitle, "asset.sign_upload"), true);
    assert.equal(canReadTitle(member, otherOrgTitle), false);
    assert.equal(canMutateTitle(member, otherOrgTitle, "title.update_own", "title.license"), false);
    assert.equal(canOperateOnTitle(member, otherOrgTitle, "asset.sign_upload"), false);
    assert.equal(canReadTitle({ ...member, organizationId: null }, sameOrgTitle), false);
    assert.equal(canReadTitle({ ...member, emailVerified: false }, sameOrgTitle), false);
    assert.equal(canReadTitle({ ...member, accountType: "buyer" }, sameOrgTitle), false);
    assert.equal(canReadTitle(member, creatorOwnedSameName), false);
  });

  it("does not let Studio owner_user_id bypass organization scope for reads or writes", () => {
    const studioMember: Actor = {
      ...actor("shared-user", "studio"),
      organizationId: "11111111-1111-4111-8111-111111111111",
    };
    const unrelatedCreatorTitle = {
      ownerUserId: "shared-user",
      ownerAccountType: "independent_creator" as const,
      ownerOrganizationId: null,
      status: "DRAFT" as const,
    };
    const otherStudioTitle = {
      ownerUserId: "shared-user",
      ownerAccountType: "studio" as const,
      ownerOrganizationId: "22222222-2222-4222-8222-222222222222",
      status: "DRAFT" as const,
    };
    assert.equal(canReadTitle(studioMember, unrelatedCreatorTitle), false);
    assert.equal(canMutateTitle(studioMember, unrelatedCreatorTitle, "title.update_own", "title.license"), false);
    assert.equal(canOperateOnTitle(studioMember, unrelatedCreatorTitle, "asset.sign_upload"), false);
    assert.equal(canReadTitle(studioMember, otherStudioTitle), false);
    assert.equal(canMutateTitle(studioMember, otherStudioTitle, "title.update_own", "title.license"), false);
    assert.equal(canOperateOnTitle(studioMember, otherStudioTitle, "asset.sign_upload"), false);
  });

  it("enforces active Studio membership roles for shared title access and mutation", () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const title = {
      ownerUserId: "studio-owner",
      ownerAccountType: "studio" as const,
      ownerOrganizationId: orgId,
      status: "DRAFT" as const,
    };
    const sameOrg = (userId: string, role: NonNullable<Actor["studioMembershipRole"]>) => ({
      ...actor(userId, "studio", null, true, role),
      organizationId: orgId,
    });
    const owner = sameOrg("owner", "owner");
    const studioAdmin = sameOrg("admin", "admin");
    const producer = sameOrg("producer", "producer");
    const dit = sameOrg("dit", "dit");
    const genericMember = sameOrg("member", "member");
    const suspended = { ...sameOrg("suspended", "admin"), organizationId: null, studioMembershipRole: null };

    for (const permitted of [owner, studioAdmin, producer]) {
      assert.equal(canReadTitle(permitted, title), true);
      assert.equal(canMutateTitle(permitted, title, "title.update_own", "title.license"), true);
      assert.equal(canOperateOnTitle(permitted, title, "title.update_own"), true);
    }
    assert.equal(canUploadTitleAssets(owner, title), true);
    assert.equal(canUploadTitleAssets(studioAdmin, title), true);
    assert.equal(canUploadTitleAssets(producer, title), false);

    assert.equal(canReadTitle(genericMember, title), true);
    assert.equal(canMutateTitle(genericMember, title, "title.update_own", "title.license"), false);
    assert.equal(canOperateOnTitle(genericMember, title, "title.update_own"), false);
    assert.equal(canUploadTitleAssets(genericMember, title), false);

    assert.equal(canReadTitle(dit, title), false);
    assert.equal(canMutateTitle(dit, title, "title.update_own", "title.license"), false);
    assert.equal(canUploadTitleAssets(dit, title), false);
    assert.equal(canReadTitle(suspended, title), false);
  });

  it("routes operators away from the super-admin dashboard", () => {
    assert.equal(workspaceHome(creator()), "/creator");
    assert.equal(workspaceHome(studio()), "/studio");
    assert.equal(workspaceHome(buyer()), "/buyer");
    assert.equal(workspaceHome(investor()), "/investor");
    assert.equal(workspaceHome(superAdmin()), "/dashboard");
    assert.equal(workspaceHome(admin()), "/internal");
    assert.equal(workspaceHome(qc), "/internal?desk=reviewers");
    assert.equal(workspaceHome(legal), "/internal?desk=reviewers");
    assert.equal(workspaceHome(finance), "/internal?desk=reviewers");
  });
});

// Explicit CMS ingest never inherits creator permissions from a mixed account.
it("CMS ingest belongs only to verified super admins", () => {
  assert.equal(hasPermission(superAdmin(), "title.ingest_internal"), true);
  for (const a of [creator(), studio(), buyer(), admin(), viewer(), qc, legal, finance])
    assert.equal(hasPermission(a, "title.ingest_internal"), false);
});


it("reserves final approval, duplicate merge, and Loop publication to Super Admin", () => {
  const privileged = superAdmin();
  for (const staff of [admin(), viewer(), qc, legal, finance]) {
    assert.equal(hasPermission(staff, "title.approve"), false);
    assert.equal(hasPermission(staff, "title.merge_duplicate"), false);
    assert.equal(hasPermission(staff, "loop.publish"), false);
    assert.equal(hasPermission(staff, "loop.revoke"), false);
    assert.equal(hasPermission(staff, "loop.certify_playback"), false);
  }
  assert.equal(hasPermission(privileged, "title.approve"), true);
  assert.equal(hasPermission(privileged, "title.merge_duplicate"), true);
  assert.equal(hasPermission(privileged, "loop.publish"), true);
  assert.equal(hasPermission(privileged, "loop.revoke"), true);
  assert.equal(hasPermission(privileged, "loop.certify_playback"), true);
  assert.equal(hasPermission(qc, "title.qc_review"), true);
  assert.equal(hasPermission(legal, "title.rights_review"), true);
  assert.equal(hasPermission(admin(), "title.license"), true);
  assert.equal(hasPermission(admin(), "title.qc_review"), false);
  assert.equal(hasPermission(admin(), "title.rights_review"), false);
  assert.equal(hasPermission(qc, "title.rights_review"), false);
  assert.equal(hasPermission(legal, "title.qc_review"), false);
});


describe("owner-only title asset upload controls", () => {
  it("allows only the owning Creator/Studio account to use the title workspace uploader", () => {
    assert.equal(canUploadTitleAssets(creator(), { ownerUserId: "creator-a" }), true);
    assert.equal(
      canUploadTitleAssets(
        { ...studio(), organizationId: "studio-org" },
        { ownerUserId: "studio-a", ownerAccountType: "studio", ownerOrganizationId: "studio-org" },
      ),
      true,
    );
    assert.equal(canUploadTitleAssets(admin(), { ownerUserId: "creator-a" }), false);
    assert.equal(canUploadTitleAssets(superAdmin(), { ownerUserId: "creator-a" }), false);
    assert.equal(canUploadTitleAssets(legal, { ownerUserId: "creator-a" }), false);
    assert.equal(canUploadTitleAssets(qc, { ownerUserId: "creator-a" }), false);
    assert.equal(canUploadTitleAssets(creator(), { ownerUserId: "creator-b" }), false);
  });
});

describe("server-side reviewer data isolation", () => {
  it("isolates legal evidence and QC findings across all seven non-super-admin roles", () => {
    const roles = [
      ["Creator", creator(), false, false],
      ["Studio", studio(), false, false],
      ["Buyer", buyer(), false, false],
      ["Investor", investor(), false, false],
      ["Admin", admin(), true, true],
      ["Legal Reviewer", legal, true, false],
      ["QC Reviewer", qc, false, true],
    ] as const;
    for (const [name, actorValue, legalAccess, qcAccess] of roles) {
      assert.equal(canReadLegalReviewData(actorValue), legalAccess, `${name} legal data scope`);
      assert.equal(canReadQcReviewData(actorValue), qcAccess, `${name} QC data scope`);
    }
    assert.equal(canReadLegalReviewData(superAdmin()), true);
    assert.equal(canReadQcReviewData(superAdmin()), true);
    assert.equal(canReadLegalReviewData(viewer()), false);
    assert.equal(canReadQcReviewData(viewer()), false);
    assert.equal(hasPermission(admin(), "title.rights_review"), false);
    assert.equal(hasPermission(admin(), "title.qc_review"), false);
  });

  it("does not grant restricted evidence scopes from ownership or account type", () => {
    for (const actorValue of [creator(), studio(), buyer(), investor(), viewer()]) {
      assert.equal(canReadLegalReviewData(actorValue), false);
      assert.equal(canReadQcReviewData(actorValue), false);
    }
  });

  it("rejects Super Admin role on Studio, Buyer and Investor profiles", () => {
    assert.equal(isValidInternalRoleAssignment("studio", "super_admin"), false);
    assert.equal(isValidInternalRoleAssignment("buyer", "super_admin"), false);
    assert.equal(isValidInternalRoleAssignment("investor", "super_admin"), false);
    assert.equal(isValidInternalRoleAssignment("independent_creator", "super_admin"), true);
    assert.equal(isValidInternalRoleAssignment("studio", "admin"), true);
    assert.equal(isValidInternalRoleAssignment("studio", null), true);
  });
});
