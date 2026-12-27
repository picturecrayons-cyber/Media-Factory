/**
 * Publishing desk state — fail closed.
 *
 * The Publish action must never appear until the authoritative
 * publication-readiness query has loaded successfully for that title.
 * A loading/error/missing readiness row is NOT "not published": it is
 * unknown, and unknown must not offer Publish (an already-published
 * film would otherwise show a Publish button).
 */
export type PublicationQueryState = "loading" | "error" | "ready";

export type PublishingUiState =
  | "checking"
  | "unavailable"
  | "published"
  | "blocked"
  | "ready"
  | "not_published";

export function publishingUiState(input: {
  queryState: PublicationQueryState;
  readinessPresent: boolean;
  published: boolean;
  blockers: string[];
  preflightEligible?: boolean;
  preflightBlocked?: boolean;
}): PublishingUiState {
  if (input.queryState === "loading") return "checking";
  if (input.queryState === "error" || !input.readinessPresent) return "unavailable";
  if (input.published) return "published";
  // A fresh eligible preflight is the authoritative gate result and
  // overrides any stale readiness blockers.
  if (input.preflightEligible) return "ready";
  if (input.preflightBlocked || input.blockers.length > 0) return "blocked";
  return "not_published";
}

export const PUBLISHING_STATE_LABEL: Record<PublishingUiState, string> = {
  checking: "CHECKING PUBLICATION STATUS…",
  unavailable: "STATUS UNAVAILABLE — DO NOT PUBLISH",
  published: "PUBLISHED ON LOOP",
  blocked: "BLOCKED",
  ready: "READY TO PUBLISH",
  not_published: "NOT PUBLISHED",
};
