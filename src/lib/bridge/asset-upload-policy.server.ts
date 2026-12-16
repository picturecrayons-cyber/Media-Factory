/**
 * Server-only upload lifecycle policy. Never duplicate these states in client code.
 */
const UPLOADABLE_STATUSES = new Set(["DRAFT", "UPLOADING", "PREPARING"]);
const SUPPORTED_OTT_UPLOAD_KINDS = new Set([
  "master", "poster", "poster_vertical", "poster_horizontal", "thumbnail",
  "subtitle", "screener", "technical", "censor_certificate",
]);

export function isUploadableStatus(status: string) {
  return UPLOADABLE_STATUSES.has(status);
}

export function isSupportedOttUploadKind(kind: string) {
  return SUPPORTED_OTT_UPLOAD_KINDS.has(kind);
}
