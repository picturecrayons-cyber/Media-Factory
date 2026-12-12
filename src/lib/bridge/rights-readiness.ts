export type RightsAssessmentTitle = { id: string; language: string; status?: string };
export type RightsAssessmentGrant = {
  id: string; status: string; territories: unknown; languages: unknown;
  window_start: string | Date | null; window_end: string | Date | null;
  exclusivity: string; evidence?: Array<Record<string, unknown>> | null;
};
export type RightsAssessmentDocument = {
  document_id: string; evidence_type: string; document_type: string; status: string;
  verified_at?: string | Date | null; revoked_at: string | Date | null; legal_review_decision: string | null; legal_review_source_kind?: string | null;
};
export type RightsAssessmentLicense = {
  id: string; rights_grant_id: string; status: string; agreement_document_id: string | null;
  owner_accepted_at: string | Date | null; approved_at?: string | Date | null; approved_by?: string | null;
  agreement_version?: string | null; rights_owner_share_percent?: number | string | null;
  distributor_share_percent?: number | string | null; approved_rights_model?: string | null;
  approved_term_type?: string | null; approved_third_party_distribution_policy?: string | null;
  effective_at?: string | Date | null; expires_at?: string | Date | null;
};
export type RightsAssessmentLegal = { status: string; evidence?: Array<Record<string, unknown>> | null } | null;

const upper = (value: unknown) => typeof value === "string" ? value.trim().toUpperCase() : "";
const timestamp = (value: string | Date | null | undefined) => {
  if (!value) return Number.NaN;
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : Number.NaN;
};
const evidenceText = (entry: Record<string, unknown>) =>
  [entry.type, entry.verificationStatus, entry.note, entry.scope]
    .filter((value): value is string => typeof value === "string")
    .join(" ").toLowerCase();

export function assessRightsReadiness(input: {
  title: RightsAssessmentTitle;
  grants: RightsAssessmentGrant[];
  documents: RightsAssessmentDocument[];
  licenses: RightsAssessmentLicense[];
  legal: RightsAssessmentLegal;
  now?: Date;
}) {
  const reasons: string[] = [];
  const now = input.now ?? new Date();
  const titleLanguage = upper(input.title.language);
  if (!titleLanguage) reasons.push("Title language is missing.");

  const validGrants = input.grants.filter((grant) => upper(grant.status) === "VALID");
  const grantResults = validGrants.map((grant) => {
    const evidence = Array.isArray(grant.evidence)
      ? grant.evidence.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
      : [];
    const grantReasons: string[] = [];
    const languages = Array.isArray(grant.languages) ? grant.languages.map(upper) : [];
    const territories = Array.isArray(grant.territories) ? grant.territories.map(upper) : [];
    const start = timestamp(grant.window_start);
    const end = timestamp(grant.window_end);
    if (!titleLanguage || !languages.includes(titleLanguage)) grantReasons.push("Grant language does not match the title language.");
    if (!territories.some((value) => ["WORLDWIDE", "GLOBAL", "ALL", "*"].includes(value))) grantReasons.push("Worldwide territory is not granted.");
    if (upper(grant.exclusivity) !== "NON_EXCLUSIVE") grantReasons.push("Non-exclusive rights are not confirmed.");
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end <= now.getTime())
      grantReasons.push("Grant dates are missing, invalid, or expired.");

    const conflicts = evidence.filter((entry) => {
      const text = evidenceText(entry);
      return /conflict|unresolved|contradict|must not be used|pending legal review|not verified/.test(text);
    });
    if (conflicts.length) grantReasons.push("Rights evidence contains an unresolved conflict or verification blocker.");

    const acceptedDocument = (kind: "agreement" | "ownership") => {
      const typeMatch = (document: RightsAssessmentDocument) => kind === "agreement"
        ? ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT", "EXECUTED_DISTRIBUTION_AGREEMENT"].includes(upper(document.evidence_type)) &&
          ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT", "EXECUTED_DISTRIBUTION_AGREEMENT"].includes(upper(document.document_type))
        : ["OWNERSHIP_CHAIN_OF_TITLE", "CHAIN_OF_TITLE"].includes(upper(document.evidence_type)) &&
          ["OWNERSHIP_CHAIN_OF_TITLE", "CHAIN_OF_TITLE"].includes(upper(document.document_type));
      return input.documents.find((document) => {
        const referenced = evidence.some((entry) => kind === "agreement"
          ? entry.documentId === document.document_id || entry.agreementDocumentId === document.document_id || entry.agreementReference === document.document_id
          : entry.documentId === document.document_id || entry.ownershipDocumentId === document.document_id || entry.ownershipReference === document.document_id);
        return referenced && typeMatch(document) && upper(document.status) === "VERIFIED" &&
          Boolean(document.verified_at) && !document.revoked_at &&
          upper(document.legal_review_decision) === "ACCEPTED_AS_EVIDENCE" &&
          upper(document.legal_review_source_kind) === "CREATOR_DOCUMENT";
      });
    };
    const agreement = acceptedDocument("agreement");
    const ownership = acceptedDocument("ownership");
    if (!agreement) grantReasons.push("Executed agreement is not linked to this grant, verified and legally accepted as evidence.");
    if (!ownership) grantReasons.push("Ownership chain is not linked to this grant, verified and legally accepted as evidence.");

    const termsEntries = evidence
      .map((entry) => entry.commercialTerms as Record<string, unknown> | undefined)
      .filter((terms): terms is Record<string, unknown> => Boolean(terms));
    const canonicalTerms = termsEntries[0];
    const termsKey = (terms: Record<string, unknown>) => [
      Number(terms.rightsOwnerSharePct), Number(terms.distributorSharePct),
      upper(terms.exploitationModel), String(terms.agreementVersion ?? "").trim(),
    ].join("|");
    if (!canonicalTerms || !termsEntries.length) grantReasons.push("Commercial terms are not recorded against the grant.");
    if (canonicalTerms && (!upper(canonicalTerms.exploitationModel) || !String(canonicalTerms.agreementVersion ?? "").trim()))
      grantReasons.push("Exploitation model or agreement version is missing from commercial terms.");
    else if (new Set(termsEntries.map(termsKey)).size !== 1) grantReasons.push("Commercial terms conflict across recorded evidence.");
    const ownerShare = canonicalTerms ? Number(canonicalTerms.rightsOwnerSharePct) : Number.NaN;
    const distributorShare = canonicalTerms ? Number(canonicalTerms.distributorSharePct) : Number.NaN;
    if (!Number.isFinite(ownerShare) || !Number.isFinite(distributorShare) ||
        ownerShare < 0 || distributorShare < 0 || ownerShare + distributorShare !== 100)
      grantReasons.push("Commercial shares are incomplete or do not total 100%.");

    const matchingLicense = input.licenses.find((license) =>
      license.rights_grant_id === grant.id && Boolean(license.owner_accepted_at) &&
      Boolean(license.agreement_document_id) && license.agreement_document_id === agreement?.document_id &&
      ["APPROVED", "AUTHORIZED"].includes(upper(license.status)));
    if (!matchingLicense) grantReasons.push("No owner-accepted title licence is linked to this grant and executed agreement.");
    else {
      if (!matchingLicense.approved_at || !matchingLicense.approved_by) grantReasons.push("Independent legal approval of the owner-accepted licence is incomplete.");
      if (!matchingLicense.effective_at || timestamp(matchingLicense.effective_at) !== start) grantReasons.push("Licence start date does not match the grant.");
      if (!matchingLicense.expires_at || timestamp(matchingLicense.expires_at) !== end) grantReasons.push("Licence end date does not match the grant.");
      if (Number(matchingLicense.rights_owner_share_percent) !== ownerShare ||
          Number(matchingLicense.distributor_share_percent) !== distributorShare)
        grantReasons.push("Approved licence commercial terms do not match the grant evidence.");
      if (!canonicalTerms?.agreementVersion || matchingLicense.agreement_version !== canonicalTerms.agreementVersion)
        grantReasons.push("Agreement version does not match the grant evidence.");
      if (upper(matchingLicense.approved_rights_model) !== "DIGITAL_NON_EXCLUSIVE" ||
          upper(matchingLicense.approved_term_type) !== "FIXED_TERM" ||
          upper(matchingLicense.approved_third_party_distribution_policy) !== "BRIDGE_APPROVAL_REQUIRED")
        grantReasons.push("Approved licence scope or third-party distribution policy is incomplete.");
    }

    const legalEvidence = Array.isArray(input.legal?.evidence) ? input.legal.evidence : [];
    const legalGrantIds = legalEvidence
      .filter((entry) => Boolean(entry) && typeof entry === "object")
      .map((entry) => typeof entry.grantId === "string" ? entry.grantId : "")
      .filter(Boolean);
    if (upper(input.legal?.status) !== "APPROVED" || !legalGrantIds.includes(grant.id))
      grantReasons.push("Independent legal reviewer approval is not recorded for this exact grant.");

    return { grantId: grant.id, ready: grantReasons.length === 0, reasons: grantReasons };
  });

  const selected = grantResults.find((result) => result.ready);
  if (!validGrants.length) reasons.push("No VALID rights grant exists.");
  else if (!selected) {
    const first = grantResults[0];
    if (first) reasons.push(...first.reasons);
  }
  return {
    ready: Boolean(selected),
    status: selected ? "READY" as const : "PENDING" as const,
    grantId: selected?.grantId ?? null,
    reasons: selected ? [] : [...new Set(reasons)],
    reviewerApproved: upper(input.legal?.status) === "APPROVED",
    evidenceVerified: Boolean(selected),
    grants: grantResults,
  };
}
