import assert from "node:assert/strict";
import test from "node:test";
import {
  planDuplicateMasters,
  type DuplicateMasterAsset,
} from "./duplicate-master-cleanup.ts";

const SIZE = 39675600000; // Jananam master, seen 3x at identical size

function master(over: Partial<DuplicateMasterAsset>): DuplicateMasterAsset {
  return {
    id: "a",
    titleId: "t1",
    titleName: "Jananam 1947 Pranayam Thudarunnu",
    kind: "master",
    key: "k/a",
    contentType: "video/mp4",
    byteSize: SIZE,
    createdAt: "2026-12-01T00:00:00.000Z",
    referencedAsMaster: false,
    otherReferences: 0,
    legalHold: false,
    commercialHold: false,
    storagePolicy: "AUTO_SAFE",
    archivedAt: null,
    headByteSize: SIZE,
    headEtag: "etag-same",
    dbChecksum: "a".repeat(64),
    ...over,
  };
}

test("three identical masters: referenced one kept, two exact duplicates", () => {
  const groups = planDuplicateMasters([
    master({ id: "a", key: "k/a", createdAt: "2026-12-03T00:00:00.000Z" }),
    master({ id: "b", key: "k/b", referencedAsMaster: true, createdAt: "2026-12-02T00:00:00.000Z" }),
    master({ id: "c", key: "k/c", createdAt: "2026-12-01T00:00:00.000Z" }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].keep.id, "b");
  assert.deepEqual(groups[0].duplicates.map((d) => d.asset.id), ["c", "a"]);
  assert.ok(groups[0].duplicates.every((d) => d.exact));
  assert.equal(groups[0].reclaimableBytes, SIZE * 2);
});

test("same size but different checksum is never eligible", () => {
  const groups = planDuplicateMasters([
    master({ id: "a", referencedAsMaster: true }),
    master({ id: "b", key: "k/b", headEtag: "etag-different-cut", dbChecksum: "b".repeat(64) }),
  ]);
  assert.equal(groups[0].duplicates[0].exact, false);
  assert.match(groups[0].duplicates[0].blockers.join(" "), /SHA-256/);
  assert.equal(groups[0].reclaimableBytes, 0);
});

test("holds, references, protected policy and unverified objects block", () => {
  const groups = planDuplicateMasters([
    master({ id: "keep", referencedAsMaster: true }),
    master({ id: "held", key: "k/held", legalHold: true }),
    master({ id: "ref", key: "k/ref", otherReferences: 1 }),
    master({ id: "policy", key: "k/policy", storagePolicy: "NO_DELETE" }),
    master({ id: "unverified", key: "k/unv", headByteSize: null, headEtag: null }),
  ]);
  assert.ok(groups[0].duplicates.every((d) => !d.exact && d.blockers.length > 0));
  assert.equal(groups[0].reclaimableBytes, 0);
});

test("single master, other kinds and archived rows form no group", () => {
  assert.deepEqual(planDuplicateMasters([master({ id: "only" })]), []);
  assert.deepEqual(
    planDuplicateMasters([
      master({ id: "m" }),
      master({ id: "s", kind: "screener", key: "k/s" }),
      master({ id: "arch", key: "k/arch", archivedAt: "2026-12-19T00:00:00.000Z" }),
    ]),
    [],
  );
});

test("different ETag but same recorded checksum is exact; unverified oldest does not block keeper", () => {
  const groups = planDuplicateMasters([
    master({ id: "old-unverified", key: "k/old", createdAt: "2026-11-01T00:00:00.000Z", headByteSize: null, headEtag: null }),
    master({ id: "keep", key: "k/keep", createdAt: "2026-12-01T00:00:00.000Z", headEtag: "etag-1", dbChecksum: "c".repeat(64) }),
    master({ id: "dup", key: "k/dup", createdAt: "2026-12-02T00:00:00.000Z", headEtag: "etag-2", dbChecksum: "c".repeat(64) }),
  ]);
  assert.equal(groups[0].keep.id, "keep");
  const dup = groups[0].duplicates.find((d) => d.asset.id === "dup");
  assert.equal(dup?.exact, true);
});

test("ETag match alone is never exact without SHA-256", () => {
  const groups = planDuplicateMasters([
    master({ id: "a", referencedAsMaster: true, dbChecksum: null }),
    master({ id: "b", key: "k/b", dbChecksum: null }),
  ]);
  assert.equal(groups[0].duplicates[0].exact, false);
  assert.match(groups[0].duplicates[0].blockers.join(" "), /SHA-256 not recorded/);
});

test("zero-size candidates surface unresolved, never reclaimable", () => {
  const groups = planDuplicateMasters([
    master({ id: "a", referencedAsMaster: true, byteSize: 0, headByteSize: 0 }),
    master({ id: "b", key: "k/b", byteSize: 0, headByteSize: 0 }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].duplicates[0].exact, false);
  assert.match(groups[0].duplicates[0].blockers.join(" "), /byte size missing/);
  assert.equal(groups[0].reclaimableBytes, 0);
});

test("keeper prefers SHA-256 master when none is referenced", () => {
  const groups = planDuplicateMasters([
    master({ id: "old", createdAt: "2026-11-01T00:00:00.000Z", dbChecksum: null }),
    master({ id: "keep", key: "k/keep", createdAt: "2026-12-01T00:00:00.000Z" }),
    master({ id: "dup", key: "k/dup", createdAt: "2026-12-02T00:00:00.000Z" }),
  ]);
  assert.equal(groups[0].keep.id, "keep");
  assert.equal(groups[0].duplicates.find((d) => d.asset.id === "dup")?.exact, true);
});
