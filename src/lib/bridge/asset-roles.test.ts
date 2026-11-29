import assert from "node:assert/strict";
import test from "node:test";
import { hasVerifiedMasterAndArtwork } from "./asset-roles.ts";

const verifiedChecksum = { sha256: "a".repeat(64), checksum_sha256: "a".repeat(64) };
const exactVerticalArtwork = [
  { ...verifiedChecksum, kind: "master", s3_key: "verified/master" },
  { kind: "poster", s3_key: "older/unreferenced-poster" },
  { ...verifiedChecksum, kind: "poster_vertical", s3_key: "verified/current-vertical-poster" },
];

test("accepts exact non-null master and current vertical poster pointers", () => {
  assert.equal(hasVerifiedMasterAndArtwork(exactVerticalArtwork, "verified/master", "verified/current-vertical-poster"), true);
});

test("accepts sealed master and artwork pointers only when source key and asset ID match", () => {
  assert.equal(
    hasVerifiedMasterAndArtwork(
      [
        { id: "asset-123", ...verifiedChecksum, kind: "master", s3_key: "bridge/title/master/source.mov" },
        { id: "poster-123", ...verifiedChecksum, kind: "poster_vertical", s3_key: "bridge/title/poster/current.jpg" },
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
        { id: "asset-123", ...verifiedChecksum, kind: "master", s3_key: "bridge/title/master/source.mov" },
        { id: "poster-123", ...verifiedChecksum, kind: "poster", s3_key: "bridge/title/poster/current.jpg" },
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
  assert.equal(hasVerifiedMasterAndArtwork([{ ...verifiedChecksum, kind: "master", s3_key: "verified/master" }, { ...verifiedChecksum, kind: "poster", s3_key: "verified/poster" }], "verified/master", "verified/poster"), true);
});


test("rejects master or artwork without independently persisted SHA-256 checksums", () => {
  assert.equal(
    hasVerifiedMasterAndArtwork(
      [
        { kind: "master", s3_key: "verified/master" },
        { ...verifiedChecksum, kind: "poster_vertical", s3_key: "verified/current-vertical-poster" },
      ],
      "verified/master",
      "verified/current-vertical-poster",
    ),
    false,
  );
  assert.equal(
    hasVerifiedMasterAndArtwork(
      [
        { ...verifiedChecksum, kind: "master", s3_key: "verified/master" },
        { kind: "poster_vertical", s3_key: "verified/current-vertical-poster" },
      ],
      "verified/master",
      "verified/current-vertical-poster",
    ),
    false,
  );
});
