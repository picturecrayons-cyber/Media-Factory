// Direct OCI delivery for Loop master/trailer playback.
//
// Jananam 1947 streamed slowly (Abijith, 2026-12-20) because every byte
// was proxied browser -> Loop Vercel function -> Bridge Vercel function
// -> OCI, and every range request re-ran the full Bridge gate checks.
// Measured live: 5-7s time-to-first-byte and ~0.9 MB/s (~7 Mbps) through
// that chain, while the master itself is ~39.7 GB / 106 min (~50 Mbps),
// so playback could never keep up.
//
// After the same gate checks pass, Bridge now hands Loop a short-lived
// OCI pre-authenticated read URL (PAR) for the exact verified object and
// the browser ranges directly from OCI. Authorization is unchanged: the
// PAR is minted only after publication/rights/legal/QC/entitlement
// checks, for one object, and expires. Poster artwork keeps the derived
// JPEG path; it is never PAR-delivered at print-original size.

export type LoopMediaRole = "MASTER" | "POSTER" | "BACKDROP" | "TRAILER";

/**
 * PAR lifetime per role, capped by the earliest authorization expiry
 * (rental entitlement, publication window) so a direct URL never keeps
 * authorizing reads after the rental/publication ends. Master covers a
 * full viewing session + seeks within that cap. Returns 0 when no
 * usable lifetime remains; the caller then streams byte-by-byte, where
 * every range request is re-authorized.
 */
export function parTtlSeconds(
  role: LoopMediaRole,
  capEpochMs: readonly (number | null | undefined)[] = [],
  nowMs: number = Date.now(),
): number {
  const base =
    role === "MASTER" ? 6 * 60 * 60 : role === "TRAILER" ? 60 * 60 : 0;
  if (base === 0) return 0;
  let ttl = base;
  for (const cap of capEpochMs) {
    if (cap === null || cap === undefined || !Number.isFinite(cap)) continue;
    ttl = Math.min(ttl, Math.floor((cap - nowMs) / 1000));
  }
  return ttl >= 60 ? ttl : 0;
}

/**
 * Direct delivery only when the Loop proxy explicitly asks for it and
 * the role is video. Any other caller keeps the byte-streaming path, so
 * this cannot silently change other consumers of the media route.
 */
export function wantsParRedirect(
  role: LoopMediaRole,
  deliveryHeader: string | null | undefined,
): boolean {
  return (
    (role === "MASTER" || role === "TRAILER") &&
    deliveryHeader === "par-redirect"
  );
}

/**
 * The live object must match the recorded verified asset before a PAR is
 * minted: same byte size when recorded, and a content type that matches
 * the recorded type (or at least fits the video role for legacy assets
 * with no recorded type). Mirrors the streaming path's checks.
 */
export function parObjectMatchesAsset(input: {
  role: LoopMediaRole;
  recordedByteSize: number | string | null | undefined;
  recordedContentType: string | null | undefined;
  liveByteSize: number;
  liveContentType: string | null | undefined;
}): boolean {
  const recordedSize = Number(input.recordedByteSize);
  if (
    Number.isFinite(recordedSize) &&
    recordedSize > 0 &&
    input.liveByteSize !== recordedSize
  ) {
    return false;
  }
  const liveType = (input.liveContentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const recordedType = (input.recordedContentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (!liveType) return false;
  if (recordedType) {
    if (liveType === recordedType) return true;
    // OCI uploads often land as application/octet-stream while the
    // verified record carries the real video type (Jananam rendition,
    // 2026-12-27). That generic type may still direct-deliver, but
    // only with the GetObject httpResponseContentType override below
    // (parResponseContentTypeOverride) and only after the caller
    // probes the minted PAR and sees the recorded video type come
    // back. Without that probe the browser would receive
    // application/octet-stream straight from OCI and playback dies
    // with MediaError 4. Exact size was already checked above; a
    // genuine role mismatch (text/html, image/*) still fails here.
    return (
      recordedType.startsWith("video/") &&
      (liveType === "application/octet-stream" ||
        liveType === "binary/octet-stream")
    );
  }
  return liveType.startsWith("video/");
}

/**
 * OCI GetObject accepts an httpResponseContentType query parameter
 * that overrides the Content-Type response header. When the stored
 * object type is generic (application/octet-stream, as the Jananam
 * 1080p rendition uploaded outside Bridge is) but the verified asset
 * record proves a video type and the exact byte size already
 * matched, the PAR URL carries that override so the browser ranges
 * directly from OCI as video/mp4 instead of buffering through the
 * ~7 Mbps Loop/Bridge proxy chain (founder buffering, 2026-12-27).
 * Returns null when no override is needed or allowed; the caller
 * must still probe the minted PAR before redirecting, and fall
 * through to proxy streaming if OCI does not honour the override.
 */
export function parResponseContentTypeOverride(input: {
  recordedContentType: string | null | undefined;
  liveContentType: string | null | undefined;
}): string | null {
  const liveType = (input.liveContentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const recordedType = (input.recordedContentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (
    recordedType.startsWith("video/") &&
    (liveType === "application/octet-stream" ||
      liveType === "binary/octet-stream")
  ) {
    return recordedType;
  }
  return null;
}

/** Append the OCI GetObject content-type override to a PAR URL. */
export function withParContentTypeOverride(
  parUrl: string,
  overrideContentType: string | null,
): string {
  if (!overrideContentType) return parUrl;
  const url = new URL(parUrl);
  url.searchParams.set("httpResponseContentType", overrideContentType);
  return url.toString();
}

/**
 * Loop mints the signed MASTER playback token only after verifying the
 * viewer's session, single-device claim and active ₹99 rental in the
 * Loop Production database, then forwards the claims to Bridge under
 * the shared-secret signature (60-second replay window). Bridge must
 * not recheck that rental in its own legacy loop_* tables: rentals
 * now live in the separate Loop Production DB, so the Bridge-side
 * copy is stale and silently 403'd entitled playback before the
 * streaming-rendition probe ever ran (Jananam, 2026-12-27: no
 * bridge_assets streaming_copy row, old MOV master still mapped).
 * The signed entitlement expiry, when Loop sends it, still caps the
 * PAR lifetime so a direct URL never outlives the rental.
 */
export function parseSignedEntitlementExpiry(
  value: unknown,
  nowMs: number = Date.now(),
): number | null {
  const ms =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Date.parse(value)
        : NaN;
  if (!Number.isFinite(ms)) return null;
  // Active rental only, and never absurdly far out (48h rental +
  // clock skew); anything else is not a usable signed expiry.
  if (ms <= nowMs || ms > nowMs + 7 * 24 * 60 * 60 * 1000) return null;
  return ms;
}
