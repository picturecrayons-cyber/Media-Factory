export type BridgeRightsGrant = {
  id: string;
  status: string;
  territories: unknown;
  languages: unknown;
  media: unknown;
  window_start: string | Date | null;
  window_end: string | Date | null;
  exclusivity: string;
  grant_type?: string;
};

export type RightsCoverageRequest = {
  destination: "CRAYONS_LOOP";
  territories: string[];
  languages: string[];
  exploitationModels: string[];
  windowStart?: string | null;
  windowEnd?: string | null;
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
  // Loop destination and access tier must be explicitly licensed. Generic OTT,
  // STREAMING, DIGITAL or ALL labels are not evidence of TVOD permission.
  if (!grantedMedia.has(destination.toUpperCase())) return false;
  return exploitationModels.every((model) => grantedMedia.has(model.toUpperCase()));
}

function windowCovers(
  grant: BridgeRightsGrant,
  requestedStart: string | null | undefined,
  requestedEnd: string | null | undefined,
  now: Date
) {
  if (!grant.window_start || !grant.window_end || !requestedStart || !requestedEnd) return false;
  const grantStart = new Date(grant.window_start);
  const grantEnd = new Date(grant.window_end);
  const effectiveStart = new Date(requestedStart);
  const effectiveEnd = new Date(requestedEnd);

  if (![now, grantStart, grantEnd, effectiveStart, effectiveEnd].every((value) => Number.isFinite(value.getTime()))) return false;
  if (grantEnd <= grantStart || grantStart > now || grantEnd <= now) return false;
  if (effectiveEnd <= effectiveStart || effectiveEnd <= now) return false;
  if (effectiveStart < grantStart || effectiveEnd > grantEnd) return false;
  return true;
}

export function findCoveringRightsGrants(grants: BridgeRightsGrant[], request: RightsCoverageRequest) {
  const now = request.now ?? new Date();
  if ([request.territories, request.languages, request.exploitationModels].some((values) => values.length === 0 || values.some((value) => !value.trim()))) return [];
  if (request.destination !== "CRAYONS_LOOP" ||
      request.territories.length !== 1 || request.territories[0]?.trim().toUpperCase() !== "WORLDWIDE" ||
      request.languages.length !== 1 ||
      request.exploitationModels.length !== 1 || request.exploitationModels[0]?.trim().toUpperCase() !== "TVOD") return [];

  return grants.filter((grant) => {
    if (grant.status.toUpperCase() !== "VALID") return false;
    if (grant.grant_type !== "DISTRIBUTION") return false;
    if (grant.exclusivity?.toUpperCase() !== "NON_EXCLUSIVE") return false;
    const territories = asUpperStringSet(grant.territories);
    const languages = asUpperStringSet(grant.languages);
    const media = asUpperStringSet(grant.media);
    if (!coversRequested(territories, request.territories, ["WORLDWIDE", "GLOBAL", "ALL", "*"])) return false;
    if (!coversRequested(languages, request.languages, ["ALL", "*"])) return false;
    if (!mediaCovers(media, request.destination, request.exploitationModels)) return false;
    if (!windowCovers(grant, request.windowStart, request.windowEnd, now)) return false;
    return true;
  });
}

/** A publication must never choose the first of several matching grants. */
export function findCoveringRightsGrant(grants: BridgeRightsGrant[], request: RightsCoverageRequest) {
  const matches = findCoveringRightsGrants(grants, request);
  return matches.length === 1 ? matches[0] : null;
}

export function assertPublicationCanExtend(status: string, revokedAt: string | Date | null) {
  if (revokedAt || !["AUTHORIZED", "LIVE"].includes(status.toUpperCase())) {
    throw new Error("Only an active publication can be extended; suspended, revoked or expired publications require fresh authorization.");
  }
}
