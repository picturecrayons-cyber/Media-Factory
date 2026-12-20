// Serve-time poster derivative for Loop catalogue / film pages.
//
// Jananam 1947's verified vertical poster is a ~18.6 MB print original
// (4000x5840). Loop served those exact bytes in a ~360px-wide card, so on
// mobile the poster looked blank / never loaded (Abijith, 2026-12-19).
// No right-sized poster_vertical derivative exists in storage for the title,
// and generating one at upload time would not fix titles already published
// without a production-data backfill. So the Bridge media route derives a
// small JPEG at serve time from the exact verified poster asset it already
// resolved and gate-checked: same artwork, same vertical orientation
// (aspect preserved, never cropped, horizontal artwork never substituted),
// no stored derivative, no production data written, no paid image service.
//
// The derivative is cached in function-instance memory only (bounded LRU),
// keyed by the verified asset identity, so warm instances skip both the
// multi-MB object fetch and the resize. Cold instances pay one resize
// (~0.4s locally for a 4000x5840 source) and then serve ~100-200 KB
// instead of ~18.6 MB. If resizing fails for any reason the caller falls
// back to streaming the original verified bytes: a slow poster beats a
// broken one.

export const POSTER_DERIVATIVE_WIDTH = 720;
/** Hero/backdrop artwork is wide; derive at hero width, never card width. */
export const BACKDROP_DERIVATIVE_WIDTH = 1280;
export const POSTER_DERIVATIVE_QUALITY = 80;
/** At or below this the recorded poster is already web-sized; serve as-is. */
export const POSTER_DERIVATIVE_MIN_BYTES = 512 * 1024;
/** Above this, do not buffer the object in memory; stream the original. */
export const POSTER_DERIVATIVE_MAX_INPUT_BYTES = 25 * 1024 * 1024;

const DERIVABLE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/tiff",
]);

export function shouldDerivePoster(input: {
  role: string;
  byteSize: number | string | null | undefined;
  contentType: string | null | undefined;
}): boolean {
  if (input.role !== "POSTER" && input.role !== "BACKDROP") return false;
  const byteSize = Number(input.byteSize);
  if (
    !Number.isFinite(byteSize) ||
    byteSize <= POSTER_DERIVATIVE_MIN_BYTES ||
    byteSize > POSTER_DERIVATIVE_MAX_INPUT_BYTES
  ) {
    return false;
  }
  // Legacy poster assets may carry no recorded content_type; the caller
  // still verifies the upstream type is an image before deriving.
  const contentType = (input.contentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  return !contentType || DERIVABLE_IMAGE_TYPES.has(contentType);
}

export function isDerivablePosterType(contentType: string): boolean {
  return DERIVABLE_IMAGE_TYPES.has(
    contentType.split(";")[0].trim().toLowerCase(),
  );
}

export function posterDerivativeCacheKey(
  asset: {
    id: string;
    byte_size: number | string | null | undefined;
    checksum_sha256?: string | null;
  },
  width: number = POSTER_DERIVATIVE_WIDTH,
): string {
  return [
    asset.id,
    String(asset.byte_size ?? ""),
    asset.checksum_sha256 ?? "",
    `w${width}q${POSTER_DERIVATIVE_QUALITY}`,
  ].join(":");
}

/** Bounded in-memory LRU for derived posters; never persisted. */
export class PosterDerivativeCache {
  private entries = new Map<string, Uint8Array>();
  private totalBytes = 0;

  private maxEntries: number;
  private maxBytes: number;

  constructor(maxEntries = 8, maxBytes = 4 * 1024 * 1024) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  get(key: string): Uint8Array | undefined {
    const value = this.entries.get(key);
    if (!value) return undefined;
    // Refresh recency.
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: Uint8Array): void {
    if (value.byteLength > this.maxBytes) return;
    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.byteLength;
      this.entries.delete(key);
    }
    this.entries.set(key, value);
    this.totalBytes += value.byteLength;
    while (
      this.entries.size > this.maxEntries ||
      this.totalBytes > this.maxBytes
    ) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      const evicted = this.entries.get(oldest);
      this.entries.delete(oldest);
      if (evicted) this.totalBytes -= evicted.byteLength;
    }
  }
}

export const posterDerivativeCache = new PosterDerivativeCache();

/**
 * Resize the verified poster bytes to a card-sized JPEG. Aspect ratio is
 * preserved and the image is never enlarged or cropped, so a vertical
 * poster stays vertical. EXIF orientation is applied so phone-uploaded
 * artwork is not served sideways. Throws on undecodable input; the caller
 * falls back to the original bytes.
 */
export async function derivePosterJpeg(
  input: Uint8Array,
  width: number = POSTER_DERIVATIVE_WIDTH,
): Promise<Uint8Array> {
  const { default: sharp } = await import("sharp");
  const output = await sharp(input, {
    // 4000x5840 print posters are ~23 MP; cap well above that so a
    // decompression bomb cannot exhaust function memory.
    limitInputPixels: 64_000_000,
    failOn: "error",
  })
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .jpeg({ quality: POSTER_DERIVATIVE_QUALITY, mozjpeg: true })
    .toBuffer();
  return new Uint8Array(output);
}
