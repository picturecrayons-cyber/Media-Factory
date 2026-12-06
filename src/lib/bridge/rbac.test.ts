import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertPermission, canAccessAdminWorkstations, canAccessDashboard, canAccessStudioWorkspace, isFounderDualCapabilityActor, canAccessTitleWorkspace, canGrantInternalRole, canMutateTitle, canOperateOnTitle, canReadTitle, canReadLegalReviewData, canReadQcReviewData, isValidInternalRoleAssignment, hasPermission, hasStaffPermission, permissionForTransition, workspaceHome, permissionsFor } from "./rbac.ts";
import type { Actor } from "./rbac.ts";
import { PERMISSIONS } from "./types.ts";
import { isExistingSuperAdminIdentity, isFounderSuperAdminIdentity } from "./rbac.ts";

const actor = (
  userId: string,
  accountType: Actor["accountType"],
  internalRole: Actor["internalRole"] = null,
  emailVerified = true,
): Actor => ({ userId, emailVerified, accountType, internalRole });
const creator = (verified = true) => actor("creator-a", "independent_creator", null, verified);
const studio = () => actor("studio-a", "studio");
const buyer = () => actor("buyer-a", "buyer");
const investor = () => actor("investor-a", "investor");
const admin = () => actor("admin-a", "independent_creator", "admin");
const superAdmin = () => actor("super-a", "independent_creator", "super_admin");
const viewer = () => actor("viewer-a", "independent_creator", "viewer");
const qc = actor("qc1", "independent_creator", "qc_reviewer");
const legal = actor("legal1", "independent_creator", "legal_reviewer");
const finance = actor("finance1", "independent_creator", "finance");

describe("PRD authorization matrix", () => {
  it("preserves the existing independent_creator Super Admin only when the exact identity is bound", () => {
    assert.equal(isValidInternalRoleAssignment("independent_creator", "super_admin", true), true);
    assert.equal(isValidInternalRoleAssignment("independent_creator", "super_admin", false), false);
    assert.equal(isValidInternalRoleAssignment("buyer", "super_admin", true), false);
  });

  it("fails closed until email is verified", () => {
    assert.equal(hasPermission(creator(false), "title.create"), false);
    assert.throws(() => assertPermission(creator(false), "title.create"), /Email verification/);
  });

  it("creator and studio can manage only their own private titles", () => {
    for (const owner of [creator(), studio()]) {
      assert.equal(hasPermission(owner, "title.create"), true);
      assert.equal(hasPermission(owner, "asset.sign_upload"), true);
      assert.equal(canReadTitle(owner, { ownerUserId: owner.userId, status: "DRAFT" }), true);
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

  it("service request permissions are limited to owners and administrative staff", () => {
    for (const owner of [creator(), studio()]) {
      assert.equal(hasPermission(owner, "service.request_create"), true);
      assert.equal(hasPermission(owner, "service.request_read"), true);
      assert.equal(hasPermission(owner, "service.request_manage"), false);
    }
    assert.equal(hasPermission(admin(), "service.request_create"), false);
    assert.equal(hasPermission(admin(), "service.request_read"), true);
    assert.equal(hasPermission(admin(), "service.request_manage"), true);
    for (const account of [buyer(), investor(), viewer(), qc, legal, finance]) {
      assert.equal(hasPermission(account, "service.request_create"), false);
      assert.equal(hasPermission(account, "service.request_read"), false);
      assert.equal(hasPermission(account, "service.request_manage"), false);
    }
    assert.equal(hasPermission(superAdmin(), "service.request_manage"), true);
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
    for (const role of ["viewer", "qc_reviewer", "legal_reviewer", "finance"] as const) {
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

  it("shares title access only with verified Studio accounts in the same Studio organization", () => {
    const member: Actor = {
      ...actor("studio-member", "studio"),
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

  it("preserves the founder's Studio organization workspace using the server-derived identity marker", () => {
      const founderId = "founder-bridge-user-id";
      const founder: Actor & { email: string } = {
        userId: founderId,
        email: "abijithasokan@crayonspictures.com",
        emailVerified: true,
        accountType: "studio",
        internalRole: "super_admin",
        organizationId: "11111111-1111-4111-8111-111111111111",
        founderIdentityBound: true,
      };
      const sameOrgTitle = {
        ownerUserId: "studio-member",
        ownerAccountType: "studio" as const,
        ownerOrganizationId: "11111111-1111-4111-8111-111111111111",
        status: "DRAFT" as const,
      };
      const otherOrgTitle = {
        ...sameOrgTitle,
        ownerOrganizationId: "22222222-2222-4222-8222-222222222222",
      };

      assert.equal(hasPermission(founder, "title.create"), true);
      assert.equal(canAccessTitleWorkspace(founder), true);
      assert.equal(canReadTitle(founder, sameOrgTitle), true);
      assert.equal(canMutateTitle(founder, sameOrgTitle, "title.update_own", "title.license"), true);
      assert.equal(canOperateOnTitle(founder, sameOrgTitle, "asset.sign_upload"), true);
      // Super Admin can read the global catalog; Studio mutation scope remains organization-bound.
      assert.equal(canReadTitle(founder, otherOrgTitle), true);
      assert.equal(canMutateTitle(founder, otherOrgTitle, "title.update_own", "title.license"), false);
      assert.equal(canOperateOnTitle(founder, otherOrgTitle, "asset.sign_upload"), false);
      assert.equal(workspaceHome(founder), "/dashboard");
  });

  it("allows only a server-bound founder marker into the Studio workspace without a browser env lookup", () => {
    const founder: Actor & { email: string } = {
      userId: "founder-bridge-user-id",
      email: "abijithasokan@crayonspictures.com",
      emailVerified: true,
      accountType: "studio",
      internalRole: "super_admin",
      founderIdentityBound: true,
    };
    assert.equal(isFounderDualCapabilityActor(founder), true);
    assert.equal(canAccessStudioWorkspace(founder), true);
    assert.equal(canAccessStudioWorkspace({ ...founder, founderIdentityBound: false }), false);
    assert.equal(canAccessStudioWorkspace({ ...founder, founderIdentityBound: undefined }), false);
    assert.equal(canAccessStudioWorkspace({ ...founder, accountType: "buyer" }), false);
    assert.equal(canAccessStudioWorkspace({ ...founder, emailVerified: false }), false);
    assert.equal(canAccessStudioWorkspace({ ...founder, internalRole: "admin" }), false);
    assert.equal(canAccessStudioWorkspace(studio()), true);
  });

  it("routes operators away from the super-admin dashboard", () => {
    assert.equal(workspaceHome(creator()), "/creator");
    assert.equal(workspaceHome(studio()), "/studio");
    assert.equal(workspaceHome(buyer()), "/buyer");
    assert.equal(workspaceHome(investor()), "/investor");
    assert.equal(workspaceHome(superAdmin()), "/dashboard");
    assert.equal(workspaceHome(admin()), "/internal");
    assert.equal(workspaceHome(qc), "/internal?desk=qc");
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
    assert.equal(isValidInternalRoleAssignment("independent_creator", "super_admin"), false);
    assert.equal(isValidInternalRoleAssignment("studio", "admin"), true);
    assert.equal(isValidInternalRoleAssignment("studio", null), true);
  });
});


describe("founder Studio + Super Admin dual capability", () => {
  const founderId = "founder-bridge-user-id";
  const originalEnv = process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID;
  const restoreFounderEnv = () => {
    if (originalEnv === undefined) delete process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID;
    else process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID = originalEnv;
  };

  it("recognizes only the configured, verified founder identity", () => {
    process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID = founderId;
      assert.equal(isFounderSuperAdminIdentity({
      userId: founderId,
      email: "abijithasokan@crayonspictures.com",
      emailVerified: true,
    }), true);
    assert.equal(isFounderSuperAdminIdentity({
      userId: "another-user",
      email: "abijithasokan@crayonspictures.com",
      emailVerified: true,
    }), false);
    assert.equal(isFounderSuperAdminIdentity({
      userId: founderId,
      email: "abijithasokan@crayonspictures.com",
      emailVerified: false,
    }), false);
    assert.equal(isFounderSuperAdminIdentity({
      userId: founderId,
      email: "other@example.com",
      emailVerified: true,
    }), false);
    restoreFounderEnv();
  });

  it("allows Studio + Super Admin only for an explicitly bound privileged identity", () => {
    process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID = founderId;
    assert.equal(isValidInternalRoleAssignment("studio", "super_admin", true), true);
    assert.equal(isValidInternalRoleAssignment("studio", "super_admin", false), false);
    assert.equal(isValidInternalRoleAssignment("platform_admin", "super_admin", true), true,
      "Testing compatibility is allowed only for an exact privileged identity");
    assert.equal(isValidInternalRoleAssignment("platform_admin", "super_admin", false), false,
      "platform_admin account_type alone must never grant Super Admin");
    assert.equal(isValidInternalRoleAssignment("independent_creator", "super_admin", false), false);
    assert.equal(isValidInternalRoleAssignment("buyer", "super_admin", true), false);
    assert.equal(isValidInternalRoleAssignment("investor", "super_admin", true), false);
    assert.equal(isValidInternalRoleAssignment("studio", "admin", false), true);
    restoreFounderEnv();
  });

  it("recognizes the existing verified Super Admin only by its configured user ID and exact email", () => {
    const original = process.env.BRIDGE_EXISTING_SUPER_ADMIN_USER_ID;
    process.env.BRIDGE_EXISTING_SUPER_ADMIN_USER_ID = "existing-super-admin-id";
    assert.equal(isExistingSuperAdminIdentity({
      userId: "existing-super-admin-id",
      email: "picturecrayons@gmail.com",
      emailVerified: true,
    }), true);
    assert.equal(isExistingSuperAdminIdentity({
      userId: "different-id",
      email: "picturecrayons@gmail.com",
      emailVerified: true,
    }), false);
    assert.equal(isExistingSuperAdminIdentity({
      userId: "existing-super-admin-id",
      email: "picturecrayons@gmail.com",
      emailVerified: false,
    }), false);
    if (original === undefined) delete process.env.BRIDGE_EXISTING_SUPER_ADMIN_USER_ID;
    else process.env.BRIDGE_EXISTING_SUPER_ADMIN_USER_ID = original;
  });

  it("retains Studio owner permissions and Super Admin permissions simultaneously", () => {
    process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID = founderId;
    const dual: Actor & { email: string } = {
      ...actor(founderId, "studio", "super_admin"),
      email: "abijithasokan@crayonspictures.com",
      organizationId: "172eb4aa-05f6-4a56-abce-d5be09ca8fb0",
      founderIdentityBound: true,
    };
    for (const permission of PERMISSIONS) {
      assert.equal(hasPermission(dual, permission), true, `missing internal permission ${permission}`);
    }
    assert.equal(permissionsFor(dual).has("title.read_own"), true);
    assert.equal(hasPermission(dual, "title.create"), true);
    assert.equal(canAccessDashboard(dual), true);
    assert.equal(workspaceHome(dual), "/dashboard");
    restoreFounderEnv();
  });
});

describe("founder Studio title ownership scope", () => {
  const founderId = "founder-bridge-user-id";
  const originalEnv = process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID;

  it("allows the bound founder to keep own and same-organization Studio title actions", () => {
    process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID = founderId;
    const founder: Actor = {
      ...actor(founderId, "studio", "super_admin"),
      email: "abijithasokan@crayonspictures.com",
      organizationId: "172eb4aa-05f6-4a56-abce-d5be09ca8fb0",
      founderIdentityBound: true,
    };
    const ownTitle = {
      ownerUserId: founderId,
      ownerAccountType: "studio" as const,
      ownerOrganizationId: "172eb4aa-05f6-4a56-abce-d5be09ca8fb0",
      status: "DRAFT" as const,
    };
    const otherStudioTitle = {
      ownerUserId: "other-studio",
      ownerAccountType: "studio" as const,
      ownerOrganizationId: "different-org",
      status: "DRAFT" as const,
    };
    assert.equal(canReadTitle(founder, ownTitle), true);
    assert.equal(canMutateTitle(founder, ownTitle, "title.update_own", "title.license"), true);
    assert.equal(canOperateOnTitle(founder, ownTitle, "asset.sign_upload"), true);
    assert.equal(canReadTitle(founder, otherStudioTitle), true,
      "Founder Super Admin can read the cross-organization title from global catalog");
    assert.equal(canMutateTitle(founder, otherStudioTitle, "title.update_own", "title.license"), false,
      "Studio title changes remain scoped to the founder-owned title");
    assert.equal(canOperateOnTitle(founder, otherStudioTitle, "asset.sign_upload"), false,
      "Studio asset upload remains scoped to the founder-owned title");
    if (originalEnv === undefined) delete process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID;
    else process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID = originalEnv;
  });

  it("does not widen Studio permissions to a different Studio account", () => {
    process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID = founderId;
    const unrelatedStudio = actor("another-studio", "studio");
    assert.equal(isValidInternalRoleAssignment("studio", "super_admin", false), false);
    assert.equal(permissionsFor(unrelatedStudio).has("title.read_own"), true,
      "ordinary Studio accounts retain their own title permissions");
    assert.equal(canReadTitle(unrelatedStudio, {
      ownerUserId: "another-studio",
      status: "DRAFT",
      ownerAccountType: "studio",
      ownerOrganizationId: "other-org",
    }), true, "ordinary Studio accounts can read their own title");
    assert.equal(hasPermission(unrelatedStudio, "title.create"), true);
    assert.equal(canAccessDashboard(unrelatedStudio), false,
      "ordinary Studio accounts do not receive Super Admin dashboard access");
    if (originalEnv === undefined) delete process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID;
    else process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID = originalEnv;
  });
});
