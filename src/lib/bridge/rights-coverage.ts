export type BridgeRightsGrant = {
  id: string;
  status: string;
  territories: unknown;
  languages: unknown;
  media: unknown;
  window_start: string | Date | null;
  window_end: string | Date | null;
  term_type?: "FIXED_TERM" | "PERPETUAL" | null;
  exclusivity: string;
};

export type RightsCoverageRequest = {
  destination: "CRAYONS_LOOP";
  territories: string[];
  languages: string[];
  exploitationModels: string[];
  windowStart?: string | null;
  windowEnd?: string | null;
  termType?: "FIXED_TERM" | "PERPETUAL" | null;
  now?: Date;
};

function asUpperStringSet(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set();
  return new Set(
    value
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim().toUpperCase())
      .filter(Boolean)
  );
}

function coversRequested(granted: Set<string>, requested: string[], wildcards: string[]) {
  if (wildcards.some((token) => granted.has(token))) return true;
  return requested.every((value) => granted.has(value.trim().toUpperCase()));
}

function mediaCovers(grantedMedia: Set<string>, destination: string, exploitationModels: string[]) {
  const broadStreaming = ["OTT", "STREAMING", "DIGITAL", "ALL", "*"].some((token) => grantedMedia.has(token));
  const destinationCovered = broadStreaming || grantedMedia.has(destination.toUpperCase());
  if (!destinationCovered) return false;

  const modelTokensPresent = ["SVOD", "TVOD", "AVOD", "FREE", "PROMOTIONAL"].some((token) => grantedMedia.has(token));
  if (!modelTokensPresent) return true;

  return exploitationModels.every((model) => grantedMedia.has(model.toUpperCase()));
}

function requestTermIsPerpetual(
  requestedEnd: string | null | undefined,
  grant: BridgeRightsGrant,
  _requestedStart: string | null | undefined,
) {
  // A request with no end is perpetual. It may only be covered by a grant
  // whose approved licence schedule is explicitly perpetual.
  return requestedEnd == null && grant.term_type === "PERPETUAL";
}

function windowCovers(
  grant: BridgeRightsGrant,
  requestedStart: string | null | undefined,
  requestedEnd: string | null | undefined,
  now: Date
) {
  const grantStart = grant.window_start ? new Date(grant.window_start) : null;
  const grantEnd = grant.window_end ? new Date(grant.window_end) : null;
  const effectiveStart = requestedStart ? new Date(requestedStart) : now;
  const effectiveEnd = requestedEnd ? new Date(requestedEnd) : null;

  if (![now, grantStart, grantEnd, effectiveStart, effectiveEnd].every((value) => value === null || Number.isFinite(value.getTime()))) return false;
  const isPerpetual = grant.term_type === "PERPETUAL";
  const requestedPerpetual = requestTermIsPerpetual(requestedEnd, grant, requestedStart);
  if (isPerpetual !== requestedPerpetual) return false;
  if (isPerpetual) {
    if (grantEnd || effectiveEnd) return false;
  } else {
    if (!grantEnd || !effectiveEnd) return false;
    if (grantEnd <= now || effectiveEnd <= effectiveStart || effectiveEnd <= now) return false;
    if (grantEnd <= (grantStart ?? effectiveStart)) return false;
    if (effectiveEnd > grantEnd) return false;
  }
  if (grantStart && effectiveStart < grantStart) return false;
  if (grantStart && grantStart > now) return false;
  if (grantEnd && effectiveStart >= grantEnd) return false;
  return true;
}

export function findCoveringRightsGrant(grants: BridgeRightsGrant[], request: RightsCoverageRequest) {
  const now = request.now ?? new Date();
  if ([request.territories, request.languages, request.exploitationModels].some((values) => values.length === 0 || values.some((value) => !value.trim()))) return null;

  return (
    grants.find((grant) => {
      if (grant.status.toUpperCase() !== "VALID") return false;

      const territories = asUpperStringSet(grant.territories);
      const languages = asUpperStringSet(grant.languages);
      const media = asUpperStringSet(grant.media);

      if (!coversRequested(territories, request.territories, ["WORLDWIDE", "GLOBAL", "ALL", "*"])) return false;
      if (!coversRequested(languages, request.languages, ["ALL", "*"])) return false;
      if (!mediaCovers(media, request.destination, request.exploitationModels)) return false;
      if (!windowCovers(grant, request.windowStart, request.windowEnd, now)) return false;

      return true;
    }) ?? null
  );
}

export function assertPublicationCanExtend(status: string, revokedAt: string | Date | null) {
  if (revokedAt || !["AUTHORIZED", "LIVE"].includes(status.toUpperCase())) {
    throw new Error("Only an active publication can be extended; suspended, revoked or expired publications require fresh authorization.");
  }
}
