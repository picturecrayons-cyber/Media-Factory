import assert from "node:assert/strict";
import test from "node:test";
import { getTitleOwnershipMismatchReasons } from "./title-ownership-reconciliation.ts";

const aligned = {
  profileExists: true,
  titleOwnerAccountType: "independent_creator",
  profileAccountType: "independent_creator",
  titleOwnerOrganizationId: null,
  profileOrganizationId: null,
  identityVerified: true,
  activeOwnerMembership: false,
};

test("accepts a verified personal Creator mapping without an organization", () => {
  assert.deepEqual(getTitleOwnershipMismatchReasons(aligned), []);
});

test("flags a title/profile account-type mismatch without changing ownership", () => {
  assert.deepEqual(
    getTitleOwnershipMismatchReasons({
      ...aligned,
      titleOwnerAccountType: "studio",
      profileOrganizationId: "studio-org",
      titleOwnerOrganizationId: null,
      activeOwnerMembership: true,
    }),
    ["TITLE_PROFILE_ACCOUNT_TYPE_MISMATCH", "STUDIO_ORGANIZATION_MAPPING_MISMATCH"],
  );
});

test("flags a Studio title whose organization differs from its linked profile", () => {
  assert.deepEqual(
    getTitleOwnershipMismatchReasons({
      ...aligned,
      titleOwnerAccountType: "studio",
      profileAccountType: "studio",
      profileOrganizationId: "org-a",
      titleOwnerOrganizationId: "org-b",
      activeOwnerMembership: true,
    }),
    ["STUDIO_ORGANIZATION_MAPPING_MISMATCH"],
  );
});

test("flags a Studio profile without an active owner membership", () => {
  assert.deepEqual(
    getTitleOwnershipMismatchReasons({
      ...aligned,
      titleOwnerAccountType: "studio",
      profileAccountType: "studio",
      profileOrganizationId: "org-a",
      titleOwnerOrganizationId: "org-a",
      activeOwnerMembership: false,
    }),
    ["ACTIVE_STUDIO_OWNER_MEMBERSHIP_MISSING"],
  );
});

test("flags missing profiles and unverified Auth identity links", () => {
  assert.deepEqual(
    getTitleOwnershipMismatchReasons({
      ...aligned,
      profileExists: false,
      identityVerified: false,
    }),
    ["OWNER_PROFILE_MISSING", "OWNER_AUTH_IDENTITY_UNVERIFIED"],
  );
});
