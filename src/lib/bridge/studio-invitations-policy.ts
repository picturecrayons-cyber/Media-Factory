export type StudioInviteRole = "admin" | "member" | "producer" | "dit";
export type StudioManagerRole = "owner" | "admin";

export type StudioInviteeProfile = {
  user_id: string;
  account_type: string;
  internal_role: string | null;
  email_verified: boolean;
  organization_id: string | null;
};

export function assertCanInviteStudioRole(managerRole: string, invitedRole: StudioInviteRole): asserts managerRole is StudioManagerRole {
  if (managerRole !== "owner" && managerRole !== "admin") {
    throw new Error("Active Studio owner/admin membership required");
  }
  if (invitedRole === "admin" && managerRole !== "owner") {
    throw new Error("Only the Studio owner can invite an Admin");
  }
}

export function assertEligibleStudioInvitee(profile: StudioInviteeProfile | undefined, managerUserId: string): asserts profile is StudioInviteeProfile {
  if (!profile || profile.user_id === managerUserId || !profile.email_verified ||
      profile.internal_role !== null || !["independent_creator", "studio"].includes(profile.account_type) ||
      profile.organization_id !== null) {
    throw new Error("This account is not eligible for Studio membership");
  }
}

export function normalizeStudioInviteEmail(email: string): string {
  return email.trim().toLowerCase();
}
