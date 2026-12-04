import type { InternalRole } from "./types";

export function assertInternalRoleChange(input: {
  actorUserId: string;
  targetUserId: string;
  targetEmailVerified: boolean;
  currentRole: string | null;
  nextRole: InternalRole | null;
  protectedSuperAdmin: boolean;
  verifiedSuperAdminCount: number;
}): void {
  if (input.actorUserId === input.targetUserId) {
    throw new Error("Self-demotion or self-role changes are not permitted");
  }
  if (input.nextRole && !input.targetEmailVerified) {
    throw new Error("Verify the user's email before granting an internal role");
  }
  if (input.nextRole === "super_admin" && !input.protectedSuperAdmin) {
    throw new Error("Super Admin is restricted to the two explicitly configured, verified identities");
  }
  if (input.protectedSuperAdmin && input.nextRole !== "super_admin") {
    throw new Error("The two protected Super Admin identities cannot be demoted through this panel");
  }
  if (
    input.currentRole === "super_admin" &&
    input.nextRole !== "super_admin" &&
    input.verifiedSuperAdminCount <= 1
  ) {
    throw new Error("The last verified Super Admin cannot be removed");
  }
}

export function assertOrganizationMembershipChange(
  membershipRole: string,
  nextStatus: "active" | "suspended" | "removed",
): void {
  if (membershipRole === "owner" && nextStatus !== "active") {
    throw new Error("Transfer verified Studio ownership before changing the owner's membership");
  }
}
