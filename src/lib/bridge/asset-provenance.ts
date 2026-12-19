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
 */
export type ProvenanceAsset = {
  id?: string | null;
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
};

export function assetObjectKey(asset: ProvenanceAsset | undefined | null): string | null {
  if (!asset) return null;
  return asset.verified_object_key || asset.s3_key || null;
}

function baseUsable(asset: ProvenanceAsset | undefined | null): boolean {
  return Boolean(
    asset &&
      assetObjectKey(asset) &&
      Number.isSafeInteger(Number(asset.byte_size)) &&
      Number(asset.byte_size) > 0 &&
      String(asset.storage_business_state ?? "ACTIVE").toUpperCase() === "ACTIVE" &&
      String(asset.restore_state ?? "READY").toUpperCase() === "READY" &&
      !asset.legal_hold &&
      !asset.commercial_hold,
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
