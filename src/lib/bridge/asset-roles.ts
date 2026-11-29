/** QC asset-role compatibility for current vertical artwork and legacy poster uploads. */
export type VerifiedAssetRef = { id?: string; kind: string; s3_key: string; sha256?: string | null; checksum_sha256?: string | null };

/** Assets passed here must already be scoped to this title and filtered to byte_size > 0. */
function hasVerifiedSha256(asset: VerifiedAssetRef): boolean {
  return /^[a-f0-9]{64}$/i.test(asset.sha256 ?? "") && /^[a-f0-9]{64}$/i.test(asset.checksum_sha256 ?? "");
}

function pointerMatchesAsset(pointer: string, asset: VerifiedAssetRef): boolean {
  return (
    asset.s3_key === pointer ||
    (!!asset.id &&
      pointer.startsWith(asset.s3_key + ".verified/") &&
      pointer.endsWith("/" + asset.id))
  );
}

export function hasVerifiedMasterAndArtwork(
  assets: readonly VerifiedAssetRef[],
  masterKey: string | null,
  posterKey: string | null,
): boolean {
  if (!masterKey || !posterKey) return false;

  // Accept an exact stored key or a sealed pointer derived from the source key
  // and immutable asset ID. Both current master and artwork must carry persisted
  // SHA-256 and checksum SHA-256 values before they can satisfy QC.
  const masterReady = assets.some(
    (asset) => asset.kind === "master" && hasVerifiedSha256(asset) && pointerMatchesAsset(masterKey, asset),
  );
  const artworkReady = assets.some(
    (asset) =>
      (asset.kind === "poster" || asset.kind === "poster_vertical") &&
      hasVerifiedSha256(asset) &&
      pointerMatchesAsset(posterKey, asset),
  );
  return masterReady && artworkReady;
}
