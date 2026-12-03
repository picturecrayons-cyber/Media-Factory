import assert from "node:assert/strict";
import test from "node:test";
import { ditVaultPolicyReady, type DitVaultPolicyConfig } from "./dit-recovery-policy.ts";

const primary: DitVaultPolicyConfig = {
  tenancy: "ocid1.tenancy.primary",
  user: "ocid1.user.primary",
  region: "ap-mumbai-1",
  privateKeyConfigured: true,
  bucket: "bridge-primary",
  prefix: "bridge-dit-primary/",
  policyVerified: true,
  policyScope: "bridge-primary/bridge-dit-primary/",
};
const recovery: DitVaultPolicyConfig = {
  tenancy: "ocid1.tenancy.primary",
  user: "ocid1.user.recovery",
  region: "ap-hyderabad-1",
  privateKeyConfigured: true,
  bucket: "bridge-recovery",
  prefix: "bridge-dit-recovery/",
  policyVerified: true,
  policyScope: "bridge-recovery/bridge-dit-recovery/",
};

test("requires two independently configured and policy-attested vault identities", () => {
  assert.equal(ditVaultPolicyReady({ primary, recovery }), true);
});

test("fails closed when either vault is not configured", () => {
  assert.equal(ditVaultPolicyReady({ primary, recovery: { ...recovery, privateKeyConfigured: false } }), false);
});

test("rejects a shared OCI principal", () => {
  assert.equal(ditVaultPolicyReady({ primary, recovery: { ...recovery, user: primary.user } }), false);
});

test("rejects shared buckets or prefixes", () => {
  assert.equal(ditVaultPolicyReady({ primary, recovery: { ...recovery, bucket: primary.bucket } }), false);
  assert.equal(ditVaultPolicyReady({ primary, recovery: { ...recovery, prefix: primary.prefix } }), false);
});

test("requires explicit verified bucket/prefix scope attestations", () => {
  assert.equal(ditVaultPolicyReady({ primary, recovery: { ...recovery, policyVerified: false } }), false);
  assert.equal(ditVaultPolicyReady({ primary, recovery: { ...recovery, policyScope: "bridge-recovery/" } }), false);
});
