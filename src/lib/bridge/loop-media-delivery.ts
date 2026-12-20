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

export type LoopMediaRole = "MASTER" | "POSTER" | "TRAILER";

/** PAR lifetime per role. Master covers a full viewing session + seeks. */
export function parTtlSeconds(role: LoopMediaRole): number {
  if (role === "MASTER") return 6 * 60 * 60;
  if (role === "TRAILER") return 60 * 60;
  return 0;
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
  if (recordedType) return liveType === recordedType;
  return liveType.startsWith("video/");
}
