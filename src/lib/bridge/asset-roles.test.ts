import assert from "node:assert/strict";
import test from "node:test";
import { hasVerifiedMasterAndArtwork, qcReviewIsCurrent } from "./asset-roles";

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


test("invalidates a passed QC review after any later title update", () => {
  assert.equal(qcReviewIsCurrent("2026-11-30T10:00:00.000Z", "2026-11-30T10:00:00.000Z"), true);
  assert.equal(qcReviewIsCurrent("2026-11-30T10:00:00.000Z", "2026-11-30T10:00:01.000Z"), false);
  assert.equal(qcReviewIsCurrent("invalid", "2026-11-30T10:00:00.000Z"), false);
});
