import assert from "node:assert/strict";
import test from "node:test";
import {
  assetMatchesTitlePointer,
  assetObjectKey,
  hasDitProvenance,
  isPublicTrailerAsset,
  isPublishableAsset,
  isReferencedArchivedAsset,
  isSealedUploadAsset,
  needsLiveOciVerification,
  publishObjectKey,
} from "./asset-provenance.ts";

const base = {
  byte_size: 100,
  storage_business_state: "ACTIVE",
  restore_state: "READY",
  legal_hold: false,
  commercial_hold: false,
};

test("DIT-mirrored provenance is publishable without live re-verification", () => {
  const asset = {
    ...base,
    id: "a1",
    s3_key: "sealed/master",
    verified_object_key: "sealed/master",
    storage_provider: "OCI",
    storage_bucket: "primary",
    storage_verified_at: "2026-01-01T00:00:00.000Z",
    checksum_sha256: "a".repeat(64),
  };
  assert.equal(hasDitProvenance(asset), true);
  assert.equal(isPublishableAsset(asset), true);
  assert.equal(needsLiveOciVerification(asset), false);
  assert.equal(assetObjectKey(asset), "sealed/master");
});

test("sealed owner upload without DIT columns is publishable, live-verified at publish", () => {
  const asset = {
    ...base,
    id: "asset-123",
    s3_key: "titles/t1/master.mp4.verified/asset-123",
    verified_object_key: null,
    storage_provider: null,
    storage_bucket: null,
    storage_verified_at: null,
    checksum_sha256: null,
  };
  assert.equal(hasDitProvenance(asset), false);
  assert.equal(isSealedUploadAsset(asset), true);
  assert.equal(isPublishableAsset(asset), true);
  assert.equal(needsLiveOciVerification(asset), true);
  assert.equal(assetObjectKey(asset), "titles/t1/master.mp4.verified/asset-123");
});

test("legacy verified asset needs live OCI verification; holds and empty rows fail", () => {
  const legacy = { ...base, id: "a2", s3_key: "legacy/poster.jpg" };
  assert.equal(isPublishableAsset(legacy), true);
  assert.equal(needsLiveOciVerification(legacy), true);
  assert.equal(isPublishableAsset({ ...legacy, byte_size: null }), false);
  assert.equal(isPublishableAsset({ ...legacy, legal_hold: true }), false);
  assert.equal(isPublishableAsset({ ...legacy, storage_business_state: "ARCHIVED" }), false);
  assert.equal(isPublishableAsset(undefined), false);
});

test("sealed title pointer matches source-key row and verifies the sealed object", () => {
  const asset = { ...base, id: "asset-9", s3_key: "titles/t1/master.mp4" };
  const pointer = "titles/t1/master.mp4.verified/asset-9";
  assert.equal(assetMatchesTitlePointer(asset, pointer), true);
  assert.equal(assetMatchesTitlePointer(asset, "titles/t1/master.mp4"), true);
  assert.equal(assetMatchesTitlePointer(asset, "titles/t1/other.mp4.verified/asset-9"), false);
  assert.equal(publishObjectKey(asset, pointer), pointer);
  assert.equal(isPublishableAsset({ ...asset, storage_business_state: "STREAMING", restore_state: "AVAILABLE" }), true);
  assert.equal(isPublishableAsset({ ...asset, storage_business_state: "ABANDONED" }), false);
  assert.equal(isReferencedArchivedAsset({ ...asset, storage_business_state: "ABANDONED", archived_at: "2026-12-19T00:00:00.000Z" }, pointer), true);
  assert.equal(isReferencedArchivedAsset({ ...asset, legal_hold: true, archived_at: "2026-12-19T00:00:00.000Z" }, pointer), false);
});

test("public trailer: trailer kind or trailer-named trailer-sized screener only", () => {
  const mb = 1024 * 1024;
  // Jananam shape: trailer upload stored as screener, key names the trailer.
  assert.equal(isPublicTrailerAsset({ kind: "screener", s3_key: "uploads/1793-TRAILER_JANANAM_1947.mp4", byte_size: 170 * mb }), true);
  assert.equal(isPublicTrailerAsset({ kind: "trailer", s3_key: "uploads/trailer.mp4", byte_size: 170 * mb }), true);
  // Private buyer screener and film-sized files never qualify.
  assert.equal(isPublicTrailerAsset({ kind: "screener", s3_key: "uploads/screener.mp4", byte_size: 170 * mb }), false);
  assert.equal(isPublicTrailerAsset({ kind: "screener", s3_key: "uploads/TRAILER.mp4", byte_size: 600 * mb }), false);
  assert.equal(isPublicTrailerAsset({ kind: "master", s3_key: "uploads/TRAILER.mp4", byte_size: 170 * mb }), false);
  assert.equal(isPublicTrailerAsset({ kind: "trailer", s3_key: "uploads/trailer.mp4", byte_size: 0 }), false);
  assert.equal(isPublicTrailerAsset(undefined), false);
});

test("streaming copy: suitable bitrate preferred, trailer/heavy copy never poses as film", async () => {
  const { isSuitableStreamingAsset, pickStreamingAsset } = await import("./asset-provenance.ts");
  const gb = 1024 * 1024 * 1024;
  const runtime = 106; // Jananam
  const copy = { ...base, id: "sc1", kind: "streaming_copy", s3_key: "titles/t1/streaming.mp4.verified/sc1", byte_size: 6 * gb };
  assert.equal(isSuitableStreamingAsset(copy, runtime), true); // ~8 Mbps
  // 720p slow-connection copy (~2.5 Mbps) also qualifies.
  assert.equal(isSuitableStreamingAsset({ ...copy, byte_size: 2 * gb }, runtime), true);
  // Trailer-sized upload in the streaming slot is rejected by bitrate.
  assert.equal(isSuitableStreamingAsset({ ...copy, byte_size: 170 * 1024 * 1024 }, runtime), false);
  // A second heavy master gains nothing.
  assert.equal(isSuitableStreamingAsset({ ...copy, byte_size: 39 * gb }, runtime), false);
  // Jananam's screener is its trailer: never the film.
  const trailerScreener = { ...base, id: "s1", kind: "screener", s3_key: "uploads/TRAILER_JANANAM.mp4", byte_size: 170 * 1024 * 1024 };
  assert.equal(isSuitableStreamingAsset(trailerScreener, runtime), false);
  // A screener never stands in for the film, even at streaming bitrate
  // with an arbitrary filename.
  const filmScreener = { ...base, id: "s2", kind: "screener", s3_key: "uploads/film.mp4", byte_size: 4 * gb };
  assert.equal(isSuitableStreamingAsset(filmScreener, runtime), false);
  assert.equal(pickStreamingAsset([filmScreener, copy], runtime)?.id, "sc1");
  assert.equal(pickStreamingAsset([filmScreener], runtime), null);
  assert.equal(pickStreamingAsset([{ ...copy, archived_at: "2026-12-20T00:00:00.000Z" }], runtime), null);
  assert.equal(pickStreamingAsset([{ ...copy, legal_hold: true }], runtime), null);
  assert.equal(pickStreamingAsset([], runtime), null);
});

test("streaming copy probe keys: exact rendition keys, no traversal", async () => {
  const { streamingCopyProbeKeys } = await import("./asset-provenance.ts");
  assert.deepEqual(streamingCopyProbeKeys("owner1", "title1"), [
    "bridge/owner1/title1/streaming_copy/streaming_copy_720p.mp4",
    "bridge/owner1/title1/streaming_copy/streaming_copy_480p.mp4",
    "bridge/owner1/title1/streaming_copy/streaming_copy_1080p.mp4",
    "bridge/owner1/title1/streaming_copy/streaming_copy.mp4",
    "bridge-private/title1/streaming_copy_720p.mp4",
    "bridge-private/title1/streaming_copy_480p.mp4",
    "bridge-private/title1/streaming_copy_1080p.mp4",
    "bridge-private/title1/streaming_copy.mp4",
  ]);
  assert.deepEqual(streamingCopyProbeKeys(null, "title1"), [
    "bridge-private/title1/streaming_copy_720p.mp4",
    "bridge-private/title1/streaming_copy_480p.mp4",
    "bridge-private/title1/streaming_copy_1080p.mp4",
    "bridge-private/title1/streaming_copy.mp4",
  ]);
  assert.deepEqual(streamingCopyProbeKeys("owner1", "../other"), []);
  assert.deepEqual(streamingCopyProbeKeys("a/b", "title1"), [
    "bridge-private/title1/streaming_copy_720p.mp4",
    "bridge-private/title1/streaming_copy_480p.mp4",
    "bridge-private/title1/streaming_copy_1080p.mp4",
    "bridge-private/title1/streaming_copy.mp4",
  ]);
});

test("streaming copy discovery: prefixes scoped, 1080p newest first", async () => {
  const { rankStreamingCopyObjects, streamingCopyProbePrefixes } =
    await import("./asset-provenance.ts");
  assert.deepEqual(streamingCopyProbePrefixes("owner1", "title1"), [
    "bridge/owner1/title1/streaming_copy/",
    "bridge-private/title1/",
  ]);
  assert.deepEqual(streamingCopyProbePrefixes("owner1", "../x"), []);
  const ranked = rankStreamingCopyObjects([
    { name: "bridge-private/title1/master.mov", timeCreated: "2026-12-27T01:00:00Z" },
    { name: "bridge/owner1/title1/streaming_copy/111-film.mp4", timeCreated: "2026-12-27T02:00:00Z" },
    { name: "bridge-private/title1/streaming_copy_1080p.mp4", timeCreated: "2026-12-27T00:30:00Z" },
    { name: "bridge/owner1/title1/streaming_copy/x.mp4.verified/abc", timeCreated: "2026-12-27T03:00:00Z" },
    { name: "bridge-private/title1/poster.mp4", timeCreated: "2026-12-27T04:00:00Z" },
  ]);
  assert.deepEqual(ranked.map((o) => o.name), [
    "bridge-private/title1/streaming_copy_1080p.mp4",
    "bridge/owner1/title1/streaming_copy/111-film.mp4",
  ]);
});

test("streaming copy: smooth 720p preferred over buffering 1080p, order-free", async () => {
  const { pickStreamingAsset, streamingAssetMbps } = await import("./asset-provenance.ts");
  const runtime = 106; // Jananam
  const mk = (id: string, bytes: number) => ({ ...base, id, kind: "streaming_copy", s3_key: `titles/t1/${id}.mp4`, byte_size: bytes });
  const p1080 = mk("p1080", 6_202_102_349); // ~7.8 Mbps, buffering
  const p720 = mk("p720", 2_200_000_000); // ~2.8 Mbps
  const p480 = mk("p480", 1_100_000_000); // ~1.4 Mbps
  assert.ok((streamingAssetMbps(p1080, runtime) ?? 0) > 7);
  assert.equal(pickStreamingAsset([p1080, p720], runtime)?.id, "p720");
  assert.equal(pickStreamingAsset([p720, p1080], runtime)?.id, "p720");
  assert.equal(pickStreamingAsset([p480, p720, p1080], runtime)?.id, "p720");
  assert.equal(pickStreamingAsset([p480, p1080], runtime)?.id, "p480");
  // Only heavy copies: lightest suitable still serves.
  assert.equal(pickStreamingAsset([p1080], runtime)?.id, "p1080");
});

test("streaming probe plan: listed 720p registers from listing size, absent keys skipped", async () => {
  const { streamingProbePlan, probeErrorStatus } = await import("./asset-provenance.ts");
  const exact = [
    "bridge/o/t/streaming_copy/streaming_copy_720p.mp4",
    "bridge/o/t/streaming_copy/streaming_copy_480p.mp4",
    "bridge/o/t/streaming_copy/streaming_copy_1080p.mp4",
  ];
  const listed = [
    { name: exact[0], size: 2_002_245_103 },
    { name: exact[2], size: 6_202_102_349 },
  ];
  // Complete listing: only listed objects, with exact sizes, no HEAD needed.
  assert.deepEqual(streamingProbePlan(exact, listed, true), [
    { key: exact[0], listedByteSize: 2_002_245_103 },
    { key: exact[2], listedByteSize: 6_202_102_349 },
  ]);
  // Incomplete listing: exact keys still HEAD-probed (null size), listed keep size.
  assert.deepEqual(streamingProbePlan(exact, listed, false), [
    { key: exact[0], listedByteSize: 2_002_245_103 },
    { key: exact[1], listedByteSize: null },
    { key: exact[2], listedByteSize: 6_202_102_349 },
  ]);
  assert.equal(probeErrorStatus(new Error("OCI object verification failed (404)")), 404);
  assert.equal(probeErrorStatus(new Error("boom")), null);
});

test("streaming probe: master-key uploader prefix included when owner differs", async () => {
  const { streamingCopyProbePrefixes, streamingCopyProbeKeys, masterKeyUploaderSegment } =
    await import("./asset-provenance.ts");
  const master = "bridge/uploader9/title1/master/123-film.mov";
  assert.equal(masterKeyUploaderSegment(master, "title1"), "uploader9");
  assert.equal(masterKeyUploaderSegment(master, "other"), null);
  assert.equal(masterKeyUploaderSegment("bridge-private/title1/x.mp4", "title1"), null);
  assert.ok(
    streamingCopyProbePrefixes("owner1", "title1", master).includes(
      "bridge/uploader9/title1/streaming_copy/",
    ),
  );
  assert.ok(
    streamingCopyProbeKeys("owner1", "title1", master).includes(
      "bridge/uploader9/title1/streaming_copy/streaming_copy_720p.mp4",
    ),
  );
  // Same uploader as owner: no duplicates.
  const prefixes = streamingCopyProbePrefixes("uploader9", "title1", master);
  assert.equal(new Set(prefixes).size, prefixes.length);
});

test("quality ladder: Jananam renditions band by Mbps, explicit pick + fallback", async () => {
  const {
    isStreamingQuality,
    pickStreamingAsset,
    streamingAssetQuality,
    streamingQualityForMbps,
  } = await import("./asset-provenance.ts");
  const runtime = 106; // Jananam
  const mk = (id: string, bytes: number) => ({ ...base, id, kind: "streaming_copy", s3_key: `titles/t1/${id}.mp4`, byte_size: bytes });
  const p480 = mk("p480", 990_493_496); // ~1.25 Mbps
  const p720 = mk("p720", 2_002_245_103); // ~2.52 Mbps
  const p1080 = mk("p1080", 6_202_102_349); // ~7.8 Mbps
  assert.equal(streamingAssetQuality(p480, runtime), "480p");
  assert.equal(streamingAssetQuality(p720, runtime), "720p");
  assert.equal(streamingAssetQuality(p1080, runtime), "1080p");
  // Band edges: 480p <= 1.8, 720p 1.8-4, 1080p > 4.
  assert.equal(streamingQualityForMbps(1.8), "480p");
  assert.equal(streamingQualityForMbps(1.81), "720p");
  assert.equal(streamingQualityForMbps(4), "720p");
  assert.equal(streamingQualityForMbps(4.01), "1080p");
  assert.equal(streamingQualityForMbps(null), null);
  assert.equal(isStreamingQuality("auto"), true);
  assert.equal(isStreamingQuality("480p"), true);
  assert.equal(isStreamingQuality("4k"), false);
  assert.equal(isStreamingQuality(undefined), false);
  assert.equal(isStreamingQuality(null), false);
  const all = [p1080, p480, p720];
  assert.equal(pickStreamingAsset(all, runtime, "480p")?.id, "p480");
  assert.equal(pickStreamingAsset(all, runtime, "720p")?.id, "p720");
  assert.equal(pickStreamingAsset(all, runtime, "1080p")?.id, "p1080");
  // Auto keeps the smooth <=4 Mbps preference (720p over 480p/1080p).
  assert.equal(pickStreamingAsset(all, runtime, "auto")?.id, "p720");
  assert.equal(pickStreamingAsset(all, runtime)?.id, "p720");
  // Requested band missing: auto fallback serves (caller probes first).
  assert.equal(pickStreamingAsset([p720, p1080], runtime, "480p")?.id, "p720");
  assert.equal(pickStreamingAsset([p480, p1080], runtime, "720p")?.id, "p480");
  assert.equal(pickStreamingAsset([p480, p720], runtime, "1080p")?.id, "p720");
  // Lightest 1080p-band copy wins over a near-master duplicate.
  const heavy1080 = mk("heavy1080", 12_000_000_000); // ~15 Mbps
  assert.equal(pickStreamingAsset([heavy1080, p1080], runtime, "1080p")?.id, "p1080");
});

test("quality ladder probe: registers 720p AND 480p, never a heavy duplicate", async () => {
  const { shouldRegisterProbedStreamingAsset } = await import("./asset-provenance.ts");
  const mbps = { p480: 1.25, p720: 2.52, p1080: 7.8 };
  // Only heavy 1080p registered, auto seeking smaller: both smaller
  // bands register in one pass; another 1080p twin never does.
  const represented: Array<"480p" | "720p" | "1080p" | null> = ["1080p"];
  for (const probeMbps of [mbps.p720, mbps.p480]) {
    assert.equal(
      shouldRegisterProbedStreamingAsset({
        probeMbps, requestedQuality: "auto", representedQualities: represented,
        hasPicked: true, pickedMbps: mbps.p1080,
      }),
      true,
    );
    represented.push(probeMbps === mbps.p720 ? "720p" : "480p");
  }
  assert.equal(
    shouldRegisterProbedStreamingAsset({
      probeMbps: 6.5, requestedQuality: "auto", representedQualities: represented,
      hasPicked: true, pickedMbps: mbps.p1080,
    }),
    false,
  );
  // Explicit 480p with only 720p registered: register 480p, skip 1080p
  // and a duplicate 720p band copy.
  assert.equal(shouldRegisterProbedStreamingAsset({
    probeMbps: mbps.p480, requestedQuality: "480p", representedQualities: ["720p"],
    hasPicked: true, pickedMbps: mbps.p720,
  }), true);
  assert.equal(shouldRegisterProbedStreamingAsset({
    probeMbps: mbps.p1080, requestedQuality: "480p", representedQualities: ["720p"],
    hasPicked: true, pickedMbps: mbps.p720,
  }), false);
  assert.equal(shouldRegisterProbedStreamingAsset({
    probeMbps: 3.1, requestedQuality: "480p", representedQualities: ["720p"],
    hasPicked: true, pickedMbps: mbps.p720,
  }), false);
  // Explicit 1080p with only 720p registered: register 1080p and the
  // 480p fallback, skip duplicate 720p.
  assert.equal(shouldRegisterProbedStreamingAsset({
    probeMbps: mbps.p1080, requestedQuality: "1080p", representedQualities: ["720p"],
    hasPicked: true, pickedMbps: mbps.p720,
  }), true);
  assert.equal(shouldRegisterProbedStreamingAsset({
    probeMbps: mbps.p480, requestedQuality: "1080p", representedQualities: ["720p", "1080p"],
    hasPicked: true, pickedMbps: mbps.p720,
  }), true);
  // Nothing registered: every band may register, one copy per band.
  assert.equal(shouldRegisterProbedStreamingAsset({
    probeMbps: mbps.p1080, requestedQuality: "auto", representedQualities: ["720p", "480p"],
    hasPicked: false, pickedMbps: null,
  }), true);
  assert.equal(shouldRegisterProbedStreamingAsset({
    probeMbps: mbps.p720, requestedQuality: "auto", representedQualities: ["720p"],
    hasPicked: false, pickedMbps: null,
  }), false);
  // Unrated probe (no runtime): only when nothing is registered.
  assert.equal(shouldRegisterProbedStreamingAsset({
    probeMbps: null, requestedQuality: "720p", representedQualities: [],
    hasPicked: false, pickedMbps: null,
  }), true);
  assert.equal(shouldRegisterProbedStreamingAsset({
    probeMbps: null, requestedQuality: "720p", representedQualities: ["720p"],
    hasPicked: true, pickedMbps: mbps.p720,
  }), false);
});
