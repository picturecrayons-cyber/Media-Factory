/**
 * Server-only Loop publication policy. Keep title status and commercial terms out of browser code.
 */
const RIGHTS_READY_STATUSES = new Set([
  "LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED",
]);
const APPROVED_TVOD_TERMS = {
  rightsOwnerSharePct: 80,
  distributorSharePct: 20,
  exploitationModel: "TVOD",
  agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
} as const;

export function isTitleDistributionStatusAllowed(status: string) {
  return RIGHTS_READY_STATUSES.has(status);
}

export function isApprovedCommercialTerms(terms: any) {
  return Boolean(terms &&
    terms.rightsOwnerSharePct === APPROVED_TVOD_TERMS.rightsOwnerSharePct &&
    terms.distributorSharePct === APPROVED_TVOD_TERMS.distributorSharePct &&
    terms.exploitationModel === APPROVED_TVOD_TERMS.exploitationModel &&
    terms.agreementVersion === APPROVED_TVOD_TERMS.agreementVersion);
}

export function matchesApprovedLicenseTerms(license: any, terms: any) {
  return Number(license.rights_owner_share_percent) === APPROVED_TVOD_TERMS.rightsOwnerSharePct &&
    Number(license.distributor_share_percent) === APPROVED_TVOD_TERMS.distributorSharePct &&
    isApprovedCommercialTerms(terms);
}

export function buildPreflightRequest(language: string, grant: any) {
  return {
    destination: "CRAYONS_LOOP" as const,
    territories: ["WORLDWIDE"],
    languages: [language],
    exploitationModels: ["TVOD"],
    windowStart: grant.window_start instanceof Date ? grant.window_start.toISOString() : String(grant.window_start),
    windowEnd: grant.window_end instanceof Date ? grant.window_end.toISOString() : String(grant.window_end),
  };
}

export function isWindowEnded(end: string | Date | null, now = Date.now()) {
  return Boolean(end && new Date(end).getTime() <= now);
}

export function isWindowOpen(start: string | Date | null, end: string | Date | null, now = Date.now()) {
  return Boolean(start && end && new Date(start).getTime() <= now && new Date(end).getTime() > now);
}

export function distributorSharePercent() {
  return APPROVED_TVOD_TERMS.distributorSharePct;
}

export function authorizationNotification(languages: string[], start: string, end: string) {
  return `Bridge authorized Crayons Loop under the approved non-exclusive digital TVOD licence. Territory: worldwide. Languages: ${languages.join(", ")}. Valid ${start} to ${end}.`;
}
