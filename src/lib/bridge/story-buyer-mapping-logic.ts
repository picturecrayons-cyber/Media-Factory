/** Pure rules for Story/Concept review -> private Buyer mapping. */
export const CONCEPT_FORMATS = ["original_series", "original_film", "original_documentary"] as const;
export type ConceptFormat = (typeof CONCEPT_FORMATS)[number];
export const FORMAT_LABEL: Record<ConceptFormat, string> = {
  original_series: "Original series",
  original_film: "Original film",
  original_documentary: "Original documentary",
};
export type ReviewDecision = "shortlist" | "reject" | "request_info";
/** Map review decisions onto existing curation_status values (no enum break). */
export function decisionToStatus(d: ReviewDecision): string {
  return d === "shortlist" ? "APPROVED" : d === "reject" ? "REJECTED" : "UNDER_REVIEW";
}
export function canMapToBuyers(curationStatus: string): boolean {
  return curationStatus === "APPROVED" || curationStatus === "INTRODUCED_TO_BUYERS";
}
export function creatorStatusLabel(curationStatus: string, mappedCount: number, interestCount: number, infoRequested: boolean): string {
  if (interestCount > 0) return "Buyer interest received";
  if (mappedCount > 0 || curationStatus === "INTRODUCED_TO_BUYERS") return "Mapped to buyers";
  if (curationStatus === "APPROVED") return "Shortlisted";
  if (curationStatus === "REJECTED") return "Not taken forward";
  if (infoRequested) return "More info requested";
  if (curationStatus === "UNDER_REVIEW") return "Under review";
  return "Submitted";
}
/** Buyer payload: creator name only with explicit consent; never contact details. */
export function buyerConceptView<T extends { creatorName: string | null; creatorNameConsent: boolean }>(c: T) {
  const { creatorNameConsent, ...rest } = c;
  return { ...rest, creatorName: creatorNameConsent ? c.creatorName : null };
}
export const RIGHTS_NOTE =
  "The submission fee covers review consideration only and does not transfer any rights. Buyer use of a concept requires a separate written agreement with the creator covering credit and payment terms.";
