// Featured-poster variant selection (pure, unit-tested).
//
// Audit 2026-12-19: the public static posters are 480x720 and were being
// stretched across Loop's ~1140px-wide modal/hero (pixelated, faces cropped),
// while the verified owner artwork in storage is up to 4000x5840 / ~18 MB.
// Titles carry right-sized artwork kinds (poster_vertical /
// poster_horizontal / thumbnail, typically ~140 KB). Each slot must ask for
// the variant matching its aspect ratio instead of one image for everything:
//   variant=vertical   -> 2:3 cards (poster_vertical first)
//   variant=horizontal -> 16:9 hero/modal/backdrop (poster_horizontal first)
// A right-sized web derivative (<= 3 MB) beats a multi-MB original even
// when it is a neighbouring artwork kind: a 273 KB thumbnail cropped by the
// slot focal point is usable immediately, while an 18 MB print poster looks
// missing for seconds on mobile. Kind preference decides within the
// right-sized tier; if no derivative exists the smallest original is served.

export type FeaturedPosterVariant = "vertical" | "horizontal";

export interface FeaturedPosterAsset {
  kind: string;
  byte_size: number | string;
  created_at?: string | Date | null;
}

const KIND_PREFERENCE: Record<FeaturedPosterVariant, string[]> = {
  vertical: ["poster_vertical", "poster", "thumbnail", "poster_horizontal"],
  horizontal: ["poster_horizontal", "thumbnail", "poster", "poster_vertical"],
};

export const FEATURED_POSTER_KINDS = [
  "poster",
  "poster_vertical",
  "poster_horizontal",
  "thumbnail",
] as const;

/** Files above this are print/original artwork, not web derivatives. */
export const RIGHT_SIZED_POSTER_BYTES = 3 * 1024 * 1024;

export function parseFeaturedPosterVariant(
  value: string | null | undefined,
): FeaturedPosterVariant {
  return value?.toLowerCase().trim() === "horizontal"
    ? "horizontal"
    : "vertical";
}

export function rankFeaturedPosterAssets<T extends FeaturedPosterAsset>(
  assets: T[],
  variant: FeaturedPosterVariant,
): T[] {
  const preference = KIND_PREFERENCE[variant];
  const kindRank = (kind: string) => {
    const i = preference.indexOf(kind);
    return i === -1 ? preference.length : i;
  };
  return [...assets]
    .filter((a) => FEATURED_POSTER_KINDS.includes(a.kind as never))
    .sort((a, b) => {
      const aBytes = Number(a.byte_size) || 0;
      const bBytes = Number(b.byte_size) || 0;
      const aRight = aBytes > 0 && aBytes <= RIGHT_SIZED_POSTER_BYTES;
      const bRight = bBytes > 0 && bBytes <= RIGHT_SIZED_POSTER_BYTES;
      // Speed tier first: never make a card/hero download a print original
      // when any verified web derivative of the same film exists.
      if (aRight !== bRight) return aRight ? -1 : 1;
      const byKind = kindRank(a.kind) - kindRank(b.kind);
      if (byKind !== 0) return byKind;
      // Newest upload wins within the tier: a replacement poster must not
      // be shadowed by an older, larger derivative of the same kind.
      const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
      const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
      if (aTime !== bTime) return bTime - aTime;
      if (aRight) return bBytes - aBytes;
      return aBytes - bBytes;
    });
}
