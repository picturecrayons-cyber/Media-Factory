import { findCoveringRightsGrant, type BridgeRightsGrant } from "./rights-coverage.ts";
import { validateLoopCommercialTerms, type CommercialTermsSummary } from "./loop-commercial-terms.ts";

type PublicationCandidate = {
  territories: string[] | null;
  languages: string[] | null;
  exploitation_models: string[] | null;
  window_start: string | Date | null;
  window_end: string | Date | null;
  loop_title_id: string | null;
  mapping_integrity_ok: boolean;
};

type ApprovedTitleLicense = {
  id: string;
  rights_grant_id: string;
  effective_at: string | Date;
  expires_at: string | Date;
  agreement_version: string;
  rights_owner_share_percent: number | string;
  distributor_share_percent: number | string;
};

type ReadinessTitle = {
  id: string;
  name: string;
  status: string;
  language: string;
  synopsis: string | null;
  content_type: string | null;
  year: number | null;
  runtime_minutes: number | null;
  master_key: string | null;
  poster_key: string | null;
  qc_approved: boolean;
  legal_grant_ids: string[];
  active_license: ApprovedTitleLicense | null;
  publication: PublicationCandidate | null;
  ott_preparation_status: string | null;
  packaging_status: string | null;
  curation_status: string | null;
  delivery_status: string | null;
};

type ReadinessGrant = BridgeRightsGrant & {
  title_id: string;
  evidence: Array<{ commercialTerms?: CommercialTermsSummary }> | null;
};

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    : [];
}

function sameInstant(left: string | Date | null, right: string | Date | null): boolean {
  if (!left || !right) return false;
  const leftTime = new Date(left).getTime();
  const rightTime = new Date(right).getTime();
  return Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime === rightTime;
}

/**
 * Calculates pre-publication eligibility from the approved title licence and its
 * exact VALID grant. A Loop publication row is an output of authorization, never
 * an input prerequisite for entering the Ready for Distribution queue.
 */
export function evaluateLoopPublicationReadiness(
  title: ReadinessTitle,
  grants: ReadinessGrant[],
  now = new Date(),
): { ready: boolean; blockers: string[]; grantId: string | null } {
  const blockers: string[] = [];
  const license = title.active_license;
  if (!license) blockers.push("An owner-accepted, independently approved title licence with accepted agreement and ownership evidence is required.");

  const grant = license
    ? grants.find((entry) =>
        entry.id === license.rights_grant_id &&
        entry.title_id === title.id &&
        entry.status.toUpperCase() === "VALID",
      ) ?? null
    : null;
  if (!grant) blockers.push("The approved title licence must reference an active VALID rights grant for this exact title.");

  const publication = title.publication;
  const terms = grant?.evidence?.find(
    (entry) => entry?.commercialTerms?.agreementVersion === license?.agreement_version,
  )?.commercialTerms;
  const requestedModels = publication
    ? stringArray(publication.exploitation_models)
    : terms?.exploitationModel ? [terms.exploitationModel] : [];
  const territories = publication
    ? stringArray(publication.territories)
    : stringArray(grant?.territories);
  const languages = publication
    ? stringArray(publication.languages)
    : (title.language?.trim() ? [title.language.trim()] : []);
  const windowStart = publication?.window_start ?? license?.effective_at ?? null;
  const windowEnd = publication?.window_end ?? license?.expires_at ?? null;

  const coveringGrant = grant && findCoveringRightsGrant([grant], {
    destination: "CRAYONS_LOOP",
    territories,
    languages,
    exploitationModels: requestedModels,
    windowStart: windowStart ? new Date(windowStart).toISOString() : null,
    windowEnd: windowEnd ? new Date(windowEnd).toISOString() : null,
    now,
  });

  if (!coveringGrant) blockers.push("The exact rights grant does not cover Crayons Loop, the requested territory, language, exploitation model and full active window.");
  if (license && grant && (
    !sameInstant(license.effective_at, grant.window_start) ||
    !sameInstant(license.expires_at, grant.window_end)
  )) blockers.push("The approved title licence term does not exactly match its referenced rights grant term.");

  const legalApproved = Boolean(grant && title.legal_grant_ids.includes(grant.id));
  if (!legalApproved) blockers.push("An authorized Legal Reviewer approval must reference this exact rights grant.");

  const commercialValidation = validateLoopCommercialTerms(
    title.id,
    terms,
    requestedModels,
    grant?.exclusivity,
  );
  if (!commercialValidation.valid) blockers.push(commercialValidation.reason);

  const licenseSharesMatch = Boolean(
    license && terms &&
    Number(license.rights_owner_share_percent) === terms.rightsOwnerSharePct &&
    Number(license.distributor_share_percent) === terms.distributorSharePct &&
    Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct) === 100,
  );
  if (!licenseSharesMatch) blockers.push("Approved title licence commercial shares must match the matching grant's recorded commercial terms.");

  const activeWindow = Boolean(
    windowStart && windowEnd &&
    Number.isFinite(new Date(windowStart).getTime()) &&
    Number.isFinite(new Date(windowEnd).getTime()) &&
    new Date(windowStart).getTime() <= now.getTime() &&
    new Date(windowEnd).getTime() > now.getTime(),
  );
  if (!activeWindow) blockers.push("An active, explicit Loop distribution window is required.");

  if (publication && license && (
    !sameInstant(publication.window_start, license.effective_at) ||
    !sameInstant(publication.window_end, license.expires_at)
  )) blockers.push("The existing publication window must match the approved title licence window.");

  const metadataComplete = Boolean(
    title.id && title.name?.trim() && title.language?.trim() && title.synopsis?.trim() &&
    title.content_type?.trim() && title.year && title.runtime_minutes && title.runtime_minutes > 0,
  );
  if (!metadataComplete) blockers.push("Complete title metadata (name, synopsis, language, type, year and runtime) is required.");
  if (!title.qc_approved) blockers.push("QC approval for the current master and artwork is required.");
  if (!title.master_key) blockers.push("QC master video is missing.");
  if (!title.poster_key) blockers.push("Artwork/poster is missing.");
  if (title.ott_preparation_status !== "READY") blockers.push("OTT preparation is not certified READY.");
  if (title.packaging_status !== "COMPLETE") blockers.push("Consumer packaging is not certified COMPLETE.");
  if (title.curation_status !== "APPROVED") blockers.push("Editorial curation is not APPROVED.");
  if (title.delivery_status !== "READY") blockers.push("Final delivery is not certified READY.");
  if (!["LICENSING_READY", "LIVE_FOR_BUYERS", "LICENSED", "DELIVERED"].includes(title.status)) {
    blockers.push(`Rights status (${title.status}) is not cleared for distribution.`);
  }
  if (!publication?.mapping_integrity_ok && publication?.loop_title_id) {
    blockers.push("Loop projection does not match the authoritative Bridge title ID and title name.");
  }

  return { ready: blockers.length === 0, blockers, grantId: coveringGrant?.id ?? null };
}
