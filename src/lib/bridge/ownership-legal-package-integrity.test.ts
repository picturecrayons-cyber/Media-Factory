import assert from "node:assert/strict";
import testCase from "node:test";
import { ownershipPackageDigest } from "./ownership-legal-package-integrity.ts";

const base = {
  titleId: "title-1",
  packageVersion: 2,
  payload: {
    claimant: { name: "Mathew", capacity: "PRODUCER" },
    rights: { territories: ["IN", "US"], platforms: ["TVOD"] },
    signature: { signerUserId: "claimant-1", consentVersion: "OWNER-LEGAL-CONSENT-1" },
  },
  agreement: "Generated producer declaration v2",
  signedName: "K. M. Mathew Kuttampuzha",
  declarationVersion: "CRAYONS-BRIDGE-OWNER-DECLARATION-1.1",
  signedAt: "2026-12-04T12:00:00.000Z",
};

testCase("package digest is deterministic across JSON object key order", () => {
  const digest = ownershipPackageDigest(base);
  const reordered = ownershipPackageDigest({
    ...base,
    payload: {
      signature: { consentVersion: "OWNER-LEGAL-CONSENT-1", signerUserId: "claimant-1" },
      rights: { platforms: ["TVOD"], territories: ["IN", "US"] },
      claimant: { capacity: "PRODUCER", name: "Mathew" },
    },
  });
  assert.equal(digest, reordered);
  assert.match(digest, /^[a-f0-9]{64}$/);
});

testCase("any change to title, version, declaration, agreement, signer or timestamp invalidates the digest", () => {
  const original = ownershipPackageDigest(base);
  const variants = [
    { ...base, titleId: "other-title" },
    { ...base, packageVersion: 3 },
    { ...base, payload: { ...base.payload, rights: { territories: ["IN"], platforms: ["TVOD"] } } },
    { ...base, agreement: "tampered agreement" },
    { ...base, signedName: "Different signer" },
    { ...base, declarationVersion: "different-version" },
    { ...base, signedAt: "2026-12-04T12:01:00.000Z" },
  ];
  for (const variant of variants) assert.notEqual(ownershipPackageDigest(variant), original);
});
