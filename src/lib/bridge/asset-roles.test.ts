import assert from "node:assert/strict";
import test from "node:test";
import { hasVerifiedMasterAndArtwork } from "./asset-roles.ts";
import { canReplaceAsset } from "./rbac.ts";

const exactVerticalArtwork = [
  { kind: "master", s3_key: "verified/master" },
  { kind: "poster", s3_key: "older/unreferenced-poster" },
  { kind: "poster_vertical", s3_key: "verified/current-vertical-poster" },
];

test("accepts exact non-null master and current vertical poster pointers", () => {
  assert.equal(hasVerifiedMasterAndArtwork(exactVerticalArtwork, "verified/master", "verified/current-vertical-poster"), true);
});

test("accepts sealed master and artwork pointers only when source key and asset ID match", () => {
  assert.equal(
    hasVerifiedMasterAndArtwork(
      [
        { id: "asset-123", kind: "master", s3_key: "bridge/title/master/source.mov" },
        { id: "poster-123", kind: "poster_vertical", s3_key: "bridge/title/poster/current.jpg" },
      ],
      "bridge/title/master/source.mov.verified/asset-123",
      "bridge/title/poster/current.jpg.verified/poster-123",
    ),
    true,
  );
});

test("rejects sealed pointers with a different asset ID", () => {
  assert.equal(
    hasVerifiedMasterAndArtwork(
      [
        { id: "asset-123", kind: "master", s3_key: "bridge/title/master/source.mov" },
        { id: "poster-123", kind: "poster", s3_key: "bridge/title/poster/current.jpg" },
      ],
      "bridge/title/master/source.mov.verified/asset-123",
      "bridge/title/poster/current.jpg.verified/other-poster",
    ),
    false,
  );
});

test("rejects null master or artwork pointers", () => {
  assert.equal(hasVerifiedMasterAndArtwork(exactVerticalArtwork, null, "verified/current-vertical-poster"), false);
  assert.equal(hasVerifiedMasterAndArtwork(exactVerticalArtwork, "verified/master", null), false);
});

test("rejects an unreferenced legacy poster when the current pointer is vertical", () => {
  assert.equal(hasVerifiedMasterAndArtwork(exactVerticalArtwork, "verified/master", "stale/poster"), false);
});

test("retains compatibility with a legacy poster when its pointer matches exactly", () => {
  assert.equal(hasVerifiedMasterAndArtwork([{ kind: "master", s3_key: "verified/master" }, { kind: "poster", s3_key: "verified/poster" }], "verified/master", "verified/poster"), true);
});


test("only a verified Super Admin may request an immutable asset replacement", () => {
  const base = { emailVerified: true, accountType: "independent_creator" as const, userId: "actor" };
  assert.equal(canReplaceAsset({ ...base, internalRole: "super_admin" }), true);
  assert.equal(canReplaceAsset({ ...base, internalRole: null }), false);
  assert.equal(canReplaceAsset({ ...base, internalRole: "admin" }), false);
  assert.equal(canReplaceAsset({ ...base, internalRole: "legal_reviewer" }), false);
  assert.equal(canReplaceAsset({ ...base, internalRole: "qc_reviewer" }), false);
  assert.equal(canReplaceAsset({ ...base, emailVerified: false, internalRole: "super_admin" }), false);
});
