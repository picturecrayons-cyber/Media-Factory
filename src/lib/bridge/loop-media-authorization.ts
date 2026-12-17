export type LoopMediaRole = "MASTER" | "POSTER" | "TRAILER" | "HLS";

type PublicationGate = {
  authorization_status: string;
  title_status: string;
  revoked_at: string | Date | null;
  approved_at: string | Date | null;
  window_start: string | Date | null;
  window_end: string | Date | null;
} | null;

export function isLoopMediaRoleAuthorized(
  publication: PublicationGate,
  role: LoopMediaRole,
  now = Date.now(),
): boolean {
  if (!publication || !["MASTER", "POSTER", "TRAILER", "HLS"].includes(role)) return false;
  if (!["AUTHORIZED", "LIVE"].includes(String(publication.authorization_status).toUpperCase())) return false;
  if (!["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(String(publication.title_status).toUpperCase())) return false;
  if (publication.revoked_at || !publication.approved_at || !publication.window_start) return false;
  const startsAt = new Date(String(publication.window_start)).getTime();
  const endsAt = publication.window_end ? new Date(String(publication.window_end)).getTime() : null;
  if (!Number.isFinite(startsAt) || startsAt > now) return false;
  if (endsAt !== null && (!Number.isFinite(endsAt) || endsAt <= now)) return false;
  return true;
}

type OciReadbackEvidence = {
  storage_provider: string | null;
  storage_bucket: string | null;
  storage_verified_at: string | Date | null;
  checksum_sha256: string | null;
  byte_size: number | string | null;
  storage_object_status: string | null;
  storage_copy_type: string | null;
  storage_object_verified_at: string | Date | null;
  storage_object_etag: string | null;
  storage_object_sha256: string | null;
  storage_object_byte_size: number | string | null;
  manifest_sha256: string | null;
  manifest_byte_size: number | string | null;
  manifest_title_id: string | null;
  primary_manifest_verified: boolean;
  recovery_bucket: string | null;
  recovery_object_key: string | null;
  recovery_object_status: string | null;
  recovery_copy_type: string | null;
  recovery_object_verified_at: string | Date | null;
  recovery_object_etag: string | null;
  recovery_object_sha256: string | null;
  recovery_object_byte_size: number | string | null;
  recovery_manifest_verified: boolean;
};

export function hasVerifiedOciReadback(asset: OciReadbackEvidence, titleId: string): boolean {
  const digest = asset.checksum_sha256?.toLowerCase() ?? "";
  const primaryDigest = asset.storage_object_sha256?.toLowerCase() ?? "";
  const recoveryDigest = asset.recovery_object_sha256?.toLowerCase() ?? "";
  const manifestDigest = asset.manifest_sha256?.toLowerCase() ?? "";
  const size = Number(asset.byte_size);
  const recoverySize = Number(asset.recovery_object_byte_size);
  return asset.storage_provider === "OCI" &&
    Boolean(asset.storage_bucket && asset.storage_verified_at) &&
    asset.storage_object_status === "VERIFIED" &&
    asset.storage_copy_type === "PRIMARY" &&
    Boolean(asset.storage_object_verified_at && asset.storage_object_etag) &&
    asset.recovery_object_status === "VERIFIED" &&
    asset.recovery_copy_type === "RECOVERY" &&
    Boolean(asset.recovery_bucket && asset.recovery_object_key && asset.recovery_object_verified_at && asset.recovery_object_etag) &&
    asset.recovery_bucket !== asset.storage_bucket &&
    asset.primary_manifest_verified === true &&
    asset.recovery_manifest_verified === true &&
    /^[a-f0-9]{64}$/.test(digest) &&
    digest === primaryDigest && digest === recoveryDigest && digest === manifestDigest &&
    Number.isSafeInteger(size) && size > 0 &&
    size === Number(asset.storage_object_byte_size) &&
    size === recoverySize &&
    size === Number(asset.manifest_byte_size) &&
    asset.manifest_title_id === titleId;
}
