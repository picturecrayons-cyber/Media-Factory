export type TitleOwnershipMismatchInput = {
  profileExists: boolean;
  titleOwnerAccountType: string;
  profileAccountType: string | null;
  titleOwnerOrganizationId: string | null;
  profileOrganizationId: string | null;
  identityVerified: boolean;
  activeOwnerMembership: boolean;
};

export type TitleOwnershipMismatchReason =
  | "OWNER_PROFILE_MISSING"
  | "TITLE_PROFILE_ACCOUNT_TYPE_MISMATCH"
  | "STUDIO_ORGANIZATION_MAPPING_MISMATCH"
  | "ACTIVE_STUDIO_OWNER_MEMBERSHIP_MISSING"
  | "OWNER_AUTH_IDENTITY_UNVERIFIED";

/** Pure, read-only classification. It never chooses a new owner or organization. */
export function getTitleOwnershipMismatchReasons(
  input: TitleOwnershipMismatchInput,
): TitleOwnershipMismatchReason[] {
  const reasons: TitleOwnershipMismatchReason[] = [];
  if (!input.profileExists) {
    reasons.push("OWNER_PROFILE_MISSING");
  } else {
    if (input.titleOwnerAccountType !== input.profileAccountType) {
      reasons.push("TITLE_PROFILE_ACCOUNT_TYPE_MISMATCH");
    }
    if (
      input.titleOwnerAccountType === "studio" &&
      input.titleOwnerOrganizationId !== input.profileOrganizationId
    ) {
      reasons.push("STUDIO_ORGANIZATION_MAPPING_MISMATCH");
    }
    if (
      input.titleOwnerAccountType === "studio" &&
      input.profileOrganizationId &&
      !input.activeOwnerMembership
    ) {
      reasons.push("ACTIVE_STUDIO_OWNER_MEMBERSHIP_MISSING");
    }
  }
  if (!input.identityVerified) reasons.push("OWNER_AUTH_IDENTITY_UNVERIFIED");
  return reasons;
}
