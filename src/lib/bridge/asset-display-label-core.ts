const ASSET_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  master: "Master",
  streaming_copy: "Streaming Copy",
  poster: "Poster",
  poster_vertical: "Vertical Poster",
  poster_horizontal: "Horizontal Poster",
  thumbnail: "Thumbnail",
  subtitle: "Subtitle",
  screener: "Trailer",
  censor_certificate: "Censor Certificate",
  technical: "Technical Document",
};

export function defaultAssetDisplayLabel(kind: string): string {
  const known = ASSET_DISPLAY_LABELS[kind];
  if (known) return known;
  return kind
    .replaceAll("_", " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
