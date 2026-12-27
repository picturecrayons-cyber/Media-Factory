/**
 * Asset provenance for Loop publish/playback.
 *
 * Two genuine verification paths exist in Bridge:
 * 1. DIT ingest: a PRIMARY storage object is verified against the ingest
 *    manifest and mirrored onto bridge_assets (storage_provider='OCI',
 *    verified_object_key, storage_verified_at, checksum_sha256).
 * 2. Owner/internal upload: confirmAssetUpload HeadObject-verifies the
 *    uploaded object in OCI, seals it to `<key>.verified/<assetId>`, and only
 *    then records byte_size and points the title master/poster key at the
 *    sealed object. Those rows never get DIT provenance columns (the DB
 *    constraint requires a DIT storage object), so publish/playback must
 *    recognise the sealed upload instead of demanding DIT columns.
 *
 * Legacy catalogue assets verified before sealing have byte_size recorded
 * and the title key pointing at the exact object; publish re-verifies those
 * live in OCI (HeadObject, exact size) before authorising.
 *
 * Sealed-pointer shape (the Jananam publish blocker): the asset row keeps
 * the SOURCE s3_key while the title master_key/poster_key points at the
 * sealed copy `<source>.verified/<assetId>`. QC already reconciles that
 * shape (asset-roles pointerMatchesAsset + the QC trigger); publish and
 * Loop media must match the same way and verify/serve the sealed pointer
 * object, not demand s3_key = title pointer.
 */
export type ProvenanceAsset = {
  id?: string | null;
  kind?: string | null;
  asset_version_id?: string | null;
  s3_key?: string | null;
  verified_object_key?: string | null;
  storage_provider?: string | null;
  storage_bucket?: string | null;
  storage_verified_at?: string | Date | null;
  checksum_sha256?: string | null;
  byte_size?: number | string | null;
  storage_business_state?: string | null;
  restore_state?: string | null;
  legal_hold?: boolean | null;
  commercial_hold?: boolean | null;
  archived_at?: string | Date | null;
};

export function assetObjectKey(asset: ProvenanceAsset | undefined | null): string | null {
  if (!asset) return null;
  return asset.verified_object_key || asset.s3_key || null;
}

// Business states that still describe a usable, in-service object. A master
// marked STREAMING/COMMERCIAL/DELIVERY by the storage policy engine is not
// archived; ABANDONED/TEMPORARY/PRESERVATION and unknown states fail closed.
const USABLE_BUSINESS_STATES = new Set(["ACTIVE", "STREAMING", "COMMERCIAL", "DELIVERY"]);
const USABLE_RESTORE_STATES = new Set(["READY", "AVAILABLE"]);

function baseUsable(asset: ProvenanceAsset | undefined | null): boolean {
  return Boolean(
    asset &&
      assetObjectKey(asset) &&
      Number.isFinite(Number(asset.byte_size)) &&
      Number(asset.byte_size) > 0 &&
      USABLE_BUSINESS_STATES.has(String(asset.storage_business_state ?? "ACTIVE").toUpperCase()) &&
      USABLE_RESTORE_STATES.has(String(asset.restore_state ?? "READY").toUpperCase()) &&
      !asset.legal_hold &&
      !asset.commercial_hold,
  );
}

/**
 * Does this asset row back the title's master_key/poster_key pointer?
 * Exact key, DIT verified key, or sealed pointer over a source-key row.
 */
export function assetMatchesTitlePointer(
  asset: ProvenanceAsset | undefined | null,
  pointer: string | null | undefined,
): boolean {
  if (!asset || !pointer) return false;
  const id = asset.id || asset.asset_version_id;
  return Boolean(
    asset.s3_key === pointer ||
      asset.verified_object_key === pointer ||
      (id && asset.s3_key && pointer === `${asset.s3_key}.verified/${id}`),
  );
}

/**
 * Object to verify/serve for a title pointer: the sealed pointer itself
 * when the row keeps the source key, otherwise the recorded object.
 */
export function publishObjectKey(
  asset: ProvenanceAsset | undefined | null,
  pointer: string | null | undefined,
): string | null {
  if (!asset) return null;
  const id = asset.id || asset.asset_version_id;
  if (pointer && id && asset.s3_key && pointer === `${asset.s3_key}.verified/${id}`) {
    return pointer;
  }
  return assetObjectKey(asset);
}

/**
 * A title-referenced asset that duplicate cleanup archived (object retained,
 * state ABANDONED) must not dead-end publish/playback: it is usable only
 * after the caller live-verifies the exact pointer object in OCI, and
 * publish restores the row. Holds still block.
 */
export function isReferencedArchivedAsset(
  asset: ProvenanceAsset | undefined | null,
  pointer: string | null | undefined,
): boolean {
  return Boolean(
    asset &&
      assetMatchesTitlePointer(asset, pointer) &&
      Number.isFinite(Number(asset.byte_size)) &&
      Number(asset.byte_size) > 0 &&
      !asset.legal_hold &&
      !asset.commercial_hold &&
      (asset.archived_at ||
        String(asset.storage_business_state ?? "").toUpperCase() === "ABANDONED"),
  );
}

/** Strict DIT-mirrored OCI provenance. */
export function hasDitProvenance(asset: ProvenanceAsset | undefined | null): boolean {
  return Boolean(
    baseUsable(asset) &&
      asset?.verified_object_key &&
      asset.storage_provider === "OCI" &&
      asset.storage_bucket &&
      asset.storage_verified_at &&
      /^[a-f0-9]{64}$/i.test(asset.checksum_sha256 || ""),
  );
}

/** Sealed owner/internal upload: s3_key is `<source>.verified/<assetId>`. */
export function isSealedUploadAsset(asset: ProvenanceAsset | undefined | null): boolean {
  const id = asset?.id || asset?.asset_version_id;
  return Boolean(
    baseUsable(asset) &&
      id &&
      asset?.s3_key &&
      asset.s3_key.endsWith(`.verified/${id}`),
  );
}

/**
 * Row-level eligibility for publish/playback. DIT and sealed-upload rows are
 * already OCI-verified; legacy rows (byte_size recorded, title key points at
 * the exact object) still need the live OCI HeadObject check at publish.
 */
export function isPublishableAsset(asset: ProvenanceAsset | undefined | null): boolean {
  return baseUsable(asset);
}

export function needsLiveOciVerification(asset: ProvenanceAsset | undefined | null): boolean {
  return isPublishableAsset(asset) && !hasDitProvenance(asset);
}

/** Public trailers are capped so a full-film screener can never pose as one. */
export const MAX_PUBLIC_TRAILER_BYTES = 512 * 1024 * 1024;

/**
 * Is this asset the title's public trailer? Trailer uploads are stored as
 * `screener` assets in Bridge (the upload slot is "Trailer"), so a screener
 * counts only when its object key names it a trailer and it is trailer-sized.
 * A private buyer screener (no trailer in the key, or film-sized) never
 * qualifies, and neither does the master.
 */
export function isPublicTrailerAsset(
  asset: ProvenanceAsset | undefined | null,
): boolean {
  if (!asset || !assetObjectKey(asset)) return false;
  const kind = String(asset.kind ?? "").toLowerCase();
  const byteSize = Number(asset.byte_size);
  if (!Number.isFinite(byteSize) || byteSize <= 0 || byteSize > MAX_PUBLIC_TRAILER_BYTES) {
    return false;
  }
  if (kind === "trailer") return true;
  if (kind !== "screener") return false;
  return /trailer/i.test(asset.s3_key || "") || /trailer/i.test(asset.verified_object_key || "");
}

/**
 * Streaming rendition selection (0-cost smooth playback, 2026-12-20).
 * Jananam published with only a 39.7 GB / 106 min master (~50 Mbps), so
 * Loop playback stuck on ordinary connections even with direct OCI
 * delivery. A smaller full-film copy fixes that without any paid
 * transcoding service: the owner exports one 1080p H.264/H.265 MP4 and
 * uploads it as `streaming_copy`; playback prefers it, master untouched.
 *
 * Suitability is bitrate-based against the title runtime so a trailer
 * can never pose as the film and a second heavy master gains nothing:
 * 1.2–20 Mbps (1080p ~8 Mbps, 720p ~2-3 Mbps for slow connections;
 * the floor keeps a trailer/teaser file from ever passing as the
 * full film — Jananam's 170 MB trailer is ~0.2 Mbps over 106 min). Without a runtime,
 * fall back to an absolute 300 MB–12 GB window.
 */
export const STREAMING_COPY_MIN_MBPS = 1.2;
export const STREAMING_COPY_MAX_MBPS = 20;
/**
 * Smooth-playback target (2026-12-27): Jananam's 1080p copy at ~7.8 Mbps
 * still buffered on the founder's connection, so a rendition at or
 * under this rate (720p ~2.8 Mbps, 480p ~1.4 Mbps) is preferred over a
 * heavier suitable copy whenever one exists. The heavier copy stays
 * registered as fallback; nothing is deleted or replaced.
 */
export const STREAMING_COPY_SMOOTH_MAX_MBPS = 4;

/**
 * Quality ladder (2026-12-27): Loop may request a rendition quality in
 * the signed media request; Bridge maps registered renditions to a
 * quality by average bitrate over the title runtime, since rows carry
 * no height column. Jananam (106 min): 480p 990,493,496 B ≈ 1.25 Mbps,
 * 720p 2,002,245,103 B ≈ 2.52 Mbps, 1080p 6,202,102,349 B ≈ 7.8 Mbps.
 * `auto` keeps the smooth preference (highest copy ≤ 4 Mbps).
 */
export type StreamingQuality = "auto" | "480p" | "720p" | "1080p";
export type StreamingQualityBand = Exclude<StreamingQuality, "auto">;

export const STREAMING_QUALITY_480_MAX_MBPS = 1.8;
export const STREAMING_QUALITY_720_MAX_MBPS = STREAMING_COPY_SMOOTH_MAX_MBPS;

export function isStreamingQuality(value: unknown): value is StreamingQuality {
  return value === "auto" || value === "480p" || value === "720p" || value === "1080p";
}

/** Quality band for an average bitrate; null when unrated. */
export function streamingQualityForMbps(
  mbps: number | null | undefined,
): StreamingQualityBand | null {
  if (mbps === null || mbps === undefined || !Number.isFinite(mbps) || mbps <= 0) {
    return null;
  }
  if (mbps <= STREAMING_QUALITY_480_MAX_MBPS) return "480p";
  if (mbps <= STREAMING_QUALITY_720_MAX_MBPS) return "720p";
  return "1080p";
}

/** Average bitrate of a streaming copy over the title runtime. */
export function streamingAssetMbps(
  asset: ProvenanceAsset | undefined | null,
  runtimeMinutes: number | null | undefined,
): number | null {
  const runtime = Number(runtimeMinutes);
  const byteSize = Number(asset?.byte_size);
  if (!Number.isFinite(runtime) || runtime <= 0 || !Number.isFinite(byteSize) || byteSize <= 0) {
    return null;
  }
  return (byteSize * 8) / (runtime * 60) / 1_000_000;
}

/** Quality band of a rendition row over the title runtime. */
export function streamingAssetQuality(
  asset: ProvenanceAsset | undefined | null,
  runtimeMinutes: number | null | undefined,
): StreamingQualityBand | null {
  return streamingQualityForMbps(streamingAssetMbps(asset, runtimeMinutes));
}

export function isSuitableStreamingAsset(
  asset: ProvenanceAsset | undefined | null,
  runtimeMinutes: number | null | undefined,
): boolean {
  if (!asset || !isPublishableAsset(asset) || asset.archived_at) return false;
  const kind = String(asset.kind ?? "").toLowerCase();
  const byteSize = Number(asset.byte_size);
  // Explicit slot only: a screener is the trailer/buyer preview and can
  // never stand in for the film, whatever its filename or size
  // (Jananam's screener is its 170 MB trailer).
  if (kind !== "streaming_copy") return false;
  const mbps = streamingAssetMbps(asset, runtimeMinutes);
  if (mbps !== null) {
    return mbps >= STREAMING_COPY_MIN_MBPS && mbps <= STREAMING_COPY_MAX_MBPS;
  }
  return byteSize >= 300 * 1024 * 1024 && byteSize <= 12 * 1024 * 1024 * 1024;
}

/**
 * Pick a suitable explicit streaming copy, if one exists.
 *
 * `auto` (default): smooth playback first — the highest-bitrate copy
 * at or under the smooth target wins (720p over 480p, both over a
 * buffering 1080p); when every suitable copy is heavier than the
 * target, the lightest one wins.
 *
 * Explicit quality: the copy in that bitrate band wins (highest in
 * the 480p/720p bands; lightest in the 1080p band, so a near-master
 * duplicate never shadows the intended ~8 Mbps copy). When no copy
 * in the requested band is registered the auto pick serves as the
 * fallback — the caller probes/registers the requested band first,
 * and a missing quality never dead-ends entitled playback.
 * Row order never decides quality.
 */
export function pickStreamingAsset<T extends ProvenanceAsset>(
  rows: readonly T[],
  runtimeMinutes: number | null | undefined,
  quality: StreamingQuality = "auto",
): T | null {
  const suitable = rows.filter((row) => isSuitableStreamingAsset(row, runtimeMinutes));
  if (suitable.length === 0) return null;
  const rated = suitable.map((row) => ({
    row,
    mbps: streamingAssetMbps(row, runtimeMinutes),
  }));
  if (quality !== "auto") {
    const inBand = rated.filter(
      (entry) => streamingQualityForMbps(entry.mbps) === quality,
    );
    if (inBand.length > 0) {
      const sorted = inBand
        .slice()
        .sort((a, b) =>
          quality === "1080p"
            ? (a.mbps ?? 0) - (b.mbps ?? 0)
            : (b.mbps ?? 0) - (a.mbps ?? 0),
        );
      return sorted[0].row;
    }
  }
  const smooth = rated
    .filter((entry) => entry.mbps !== null && entry.mbps <= STREAMING_COPY_SMOOTH_MAX_MBPS)
    .sort((a, b) => (b.mbps ?? 0) - (a.mbps ?? 0));
  if (smooth[0]) return smooth[0].row;
  const lightest = rated
    .filter((entry) => entry.mbps !== null)
    .sort((a, b) => (a.mbps ?? 0) - (b.mbps ?? 0));
  return lightest[0]?.row ?? suitable[0];
}

/**
 * May a probed (listed/HEAD-verified) rendition be registered?
 *
 * The probe registers every suitable band that is not already
 * represented — 720p AND 480p in one pass, so a smooth fallback
 * exists — but at most one copy per band, and never a heavy (1080p
 * band) copy while seeking a smaller rendition: an explicit
 * 480p/720p request, or `auto` with only a heavier-than-smooth copy
 * registered, must not register another heavy duplicate (e.g. the
 * bridge-private 1080p twin). An explicit 1080p request, or no copy
 * registered at all, may register the 1080p band alongside the
 * smaller bands. Unrated probes (no runtime) register only when
 * nothing is registered yet, as before.
 */
export function shouldRegisterProbedStreamingAsset(args: {
  probeMbps: number | null;
  requestedQuality: StreamingQuality;
  /** Bands already represented by trusted rows + this probe pass. */
  representedQualities: readonly (StreamingQualityBand | null)[];
  hasPicked: boolean;
  pickedMbps: number | null;
}): boolean {
  const band = streamingQualityForMbps(args.probeMbps);
  if (band === null) {
    return !args.hasPicked && args.representedQualities.length === 0;
  }
  if (args.representedQualities.includes(band)) return false;
  if (band === "1080p") {
    if (args.requestedQuality === "480p" || args.requestedQuality === "720p") {
      return false;
    }
    if (
      args.requestedQuality === "auto" &&
      args.hasPicked &&
      args.pickedMbps !== null &&
      args.pickedMbps > STREAMING_COPY_SMOOTH_MAX_MBPS
    ) {
      return false;
    }
    if (
      args.hasPicked &&
      args.pickedMbps !== null &&
      args.probeMbps !== null &&
      args.probeMbps >= args.pickedMbps &&
      args.requestedQuality !== "1080p"
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Deterministic OCI keys for a streaming rendition produced outside the
 * Bridge uploader (e.g. the founder's own ffmpeg encode on Oracle,
 * 2026-12-27: Jananam 1080p ~6.2 GB uploaded straight to OCI). Playback
 * HEAD-probes these exact keys only when no registered streaming_copy
 * row is suitable, registers a suitable object in bridge_assets, and
 * then prefers it like any uploaded copy. Segments are restricted so a
 * title/owner id can never traverse into another title's prefix.
 */
/**
 * Uploader segment from the title master key (`bridge/<uploader>/<title>/…`).
 * Externally encoded renditions land beside the master they were encoded
 * from, and the uploader segment is not always the title owner id
 * (Jananam 720p, 2026-12-27: listing the owner/private prefixes found only
 * the registered 1080p, while 720p sat under the master prefix).
 */
export function masterKeyUploaderSegment(
  masterKey: string | null | undefined,
  titleId: string | null | undefined,
): string | null {
  if (!masterKey || !titleId) return null;
  const parts = masterKey.split("/");
  if (parts.length < 4 || parts[0] !== "bridge" || parts[2] !== titleId) return null;
  return /^[A-Za-z0-9._-]+$/.test(parts[1]) && parts[1] !== "." && parts[1] !== ".."
    ? parts[1]
    : null;
}

export function streamingCopyProbeKeys(
  ownerUserId: string | null | undefined,
  titleId: string | null | undefined,
  masterKey?: string | null,
): string[] {
  const segment = (value: string | null | undefined) =>
    Boolean(value && /^[A-Za-z0-9._-]+$/.test(value) && value !== "." && value !== "..");
  if (!segment(titleId)) return [];
  const keys: string[] = [];
  if (segment(ownerUserId)) {
    keys.push(
      `bridge/${ownerUserId}/${titleId}/streaming_copy/streaming_copy_720p.mp4`,
      `bridge/${ownerUserId}/${titleId}/streaming_copy/streaming_copy_480p.mp4`,
      `bridge/${ownerUserId}/${titleId}/streaming_copy/streaming_copy_1080p.mp4`,
      `bridge/${ownerUserId}/${titleId}/streaming_copy/streaming_copy.mp4`,
    );
  }
  const uploader = masterKeyUploaderSegment(masterKey, titleId);
  if (uploader && uploader !== ownerUserId) {
    keys.push(
      `bridge/${uploader}/${titleId}/streaming_copy/streaming_copy_720p.mp4`,
      `bridge/${uploader}/${titleId}/streaming_copy/streaming_copy_480p.mp4`,
      `bridge/${uploader}/${titleId}/streaming_copy/streaming_copy_1080p.mp4`,
      `bridge/${uploader}/${titleId}/streaming_copy/streaming_copy.mp4`,
    );
  }
  keys.push(
    `bridge-private/${titleId}/streaming_copy_720p.mp4`,
    `bridge-private/${titleId}/streaming_copy_480p.mp4`,
    `bridge-private/${titleId}/streaming_copy_1080p.mp4`,
    `bridge-private/${titleId}/streaming_copy.mp4`,
  );
  return [...new Set(keys)];
}

/** Title-scoped prefixes searched for an externally produced rendition. */
export function streamingCopyProbePrefixes(
  ownerUserId: string | null | undefined,
  titleId: string | null | undefined,
  masterKey?: string | null,
): string[] {
  const segment = (value: string | null | undefined) =>
    Boolean(value && /^[A-Za-z0-9._-]+$/.test(value) && value !== "." && value !== "..");
  if (!segment(titleId)) return [];
  const prefixes: string[] = [];
  if (segment(ownerUserId)) {
    prefixes.push(`bridge/${ownerUserId}/${titleId}/streaming_copy/`);
  }
  const uploader = masterKeyUploaderSegment(masterKey, titleId);
  if (uploader && uploader !== ownerUserId) {
    prefixes.push(`bridge/${uploader}/${titleId}/streaming_copy/`);
  }
  prefixes.push(`bridge-private/${titleId}/`);
  return [...new Set(prefixes)];
}

/**
 * Rank listed rendition objects: explicit 720p smooth copy first, then
 * 480p, then 1080p, then newest. Only .mp4 objects naming a streaming
 * copy qualify, and
 * sealed `.verified/` copies are left to their registered rows.
 */
export function rankStreamingCopyObjects<T extends { name: string; timeCreated?: string | null }>(
  objects: readonly T[],
): T[] {
  return objects
    .filter(
      (object) =>
        object.name.toLowerCase().endsWith(".mp4") &&
        (/streaming_copy/i.test(object.name) ||
          object.name.includes("/streaming_copy/")) &&
        !object.name.includes(".verified/"),
    )
    .slice()
    .sort((a, b) => {
      const rank = (name: string) =>
        /streaming_copy_720p\.mp4$/i.test(name)
          ? 0
          : /streaming_copy_480p\.mp4$/i.test(name)
            ? 1
            : /streaming_copy_1080p\.mp4$/i.test(name)
              ? 2
              : 3;
      const byRank = rank(a.name) - rank(b.name);
      if (byRank !== 0) return byRank;
      return String(b.timeCreated ?? "").localeCompare(String(a.timeCreated ?? ""));
    });
}

/**
 * Probe plan for externally produced renditions (Jananam 720p,
 * 2026-12-27): the authenticated title-scoped listing already proves
 * existence and exact byte size, so a listed object registers from the
 * listing size without a second HEAD (HEAD probes were failing for the
 * uploaded 720p/480p while listing and PAR delivery worked, so the
 * heavy 1080p kept serving). When every prefix listed completely,
 * exact keys absent from the listing do not exist — probing them only
 * added ~1s of 404 HEAD latency each before playback could start.
 * When listing is incomplete/failed, exact keys are HEAD-probed as
 * before. Delivery still HEAD/PAR-probes the exact size before any
 * direct URL is minted.
 */
export function streamingProbePlan(
  exactKeys: readonly string[],
  listedObjects: readonly { name: string; size: number }[],
  listingComplete: boolean,
): Array<{ key: string; listedByteSize: number | null }> {
  const listedSize = new Map(
    listedObjects
      .filter((object) => Number.isSafeInteger(object.size) && object.size > 0)
      .map((object) => [object.name, object.size]),
  );
  if (listingComplete) {
    return [...listedSize.entries()].map(([key, size]) => ({
      key,
      listedByteSize: size,
    }));
  }
  const plan: Array<{ key: string; listedByteSize: number | null }> = [];
  const seen = new Set<string>();
  for (const key of [...exactKeys, ...listedSize.keys()]) {
    if (seen.has(key)) continue;
    seen.add(key);
    plan.push({ key, listedByteSize: listedSize.get(key) ?? null });
  }
  return plan;
}

/** Safe probe-failure detail for logs: HTTP status only, never keys/secrets. */
export function probeErrorStatus(error: unknown): number | null {
  const message = error instanceof Error ? error.message : "";
  const match = message.match(/\((\d{3})\)/);
  return match ? Number(match[1]) : null;
}
