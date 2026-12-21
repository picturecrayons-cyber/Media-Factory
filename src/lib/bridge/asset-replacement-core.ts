/** Super Admin asset replacement request (trailer / vertical poster). */
export const REPLACEMENT_KINDS = ["trailer", "vertical_poster"] as const;
export type ReplacementKind = (typeof REPLACEMENT_KINDS)[number];

export const REPLACEMENT_ASSET_KINDS: Record<ReplacementKind, readonly string[]> = {
  // Trailer uploads are stored as screener assets in Bridge.
  trailer: ["screener"],
  // Legacy poster uploads count as the vertical poster slot.
  vertical_poster: ["poster_vertical", "poster"],
};

export function replacementLabel(kind: ReplacementKind): string {
  return kind === "trailer" ? "trailer" : "vertical poster";
}

export function replacementLabels(kinds: readonly ReplacementKind[]): string {
  return kinds.map(replacementLabel).join(" + ");
}

export function replacementOwnerMessage(titleName: string, kinds: readonly ReplacementKind[]): string {
  return `Please upload a fresh ${replacementLabels(kinds)} for ${titleName} in your Bridge dashboard (film -> Upload). The old file has been archived by Bridge and will not be used. Nothing else is needed from you for this step.`;
}
