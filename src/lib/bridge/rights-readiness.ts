export type RightsAssessmentTitle = { id: string; language: string; status?: string };
export type RightsAssessmentGrant = {
  id: string; status: string; territories: unknown; languages: unknown;
  window_start: string | Date | null; window_end: string | Date | null;
  exclusivity: string; evidence?: Array<Record<string, unknown>> | null;
};
export type RightsAssessmentDocument = {
  document_id: string; evidence_type: string; document_type: string; status: string;
  verified_at?: string | Date | null; revoked_at: string | Date | null;
  legal_review_decision: string | null; legal_review_source_kind?: string | null;
};
export type RightsAssessmentLicense = {
  id: string; rights_grant_id: string; status: string; agreement_document_id: string | null;
  owner_accepted_at: string | Date | null; approved_at?: string | Date | null; approved_by?: string | null;
  agreement_version?: string | null; rights_owner_share_percent?: number | string | null;
  distributor_share_percent?: number | string | null; approved_rights_model?: string | null;
  approved_term_type?: string | null; approved_third_party_distribution_policy?: string | null;
  effective_at?: string | Date | null; expires_at?: string | Date | null;
};
export type RightsAssessmentLegal = {
  status: string;
  evidence?: Array<{ grantId?: string; note?: string }> | null;
  reviewer_role?: string | null;
  reviewer_email_verified?: boolean | null;
} | null;

const upper = (value: unknown) => typeof value === "string" ? value.trim().toUpperCase() : "";
const timestamp = (value: string | Date | null | undefined) => {
  if (!value) return Number.NaN;
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : Number.NaN;
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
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
  const now = input.now ?? new Date();
  const titleLanguage = upper(input.title.language);
  const legalEvidence = Array.isArray(input.legal?.evidence)
    ? input.legal.evidence.filter((entry) => Boolean(entry) && typeof entry === "object")
    : [];
  const legalGrantIds = legalEvidence
    .map((entry) => typeof entry.grantId === "string" ? entry.grantId : "")
    .filter(Boolean);

  const reconciliationGrants = input.grants.filter((grant) =>
    ["VALID", "DRAFT"].includes(upper(grant.status)),
  );
  const scopeSnapshot = (grant: RightsAssessmentGrant) => {
    const evidence = Array.isArray(grant.evidence) ? grant.evidence.filter(isRecord) : [];
    const terms = evidence.map((entry) => entry.commercialTerms).filter(isRecord).map((entry) => [
      Number(entry.rightsOwnerSharePct), Number(entry.distributorSharePct),
      upper(entry.exploitationModel), String(entry.agreementVersion ?? "").trim(),
    ].join("|")).sort();
    const normalized = (value: unknown) => Array.isArray(value)
      ? value.map(upper).sort().join(",")
      : upper(value);
    return [
      normalized(grant.territories), normalized(grant.languages), normalized(grant.exclusivity),
      timestamp(grant.window_start), timestamp(grant.window_end), terms.join(";"),
    ].join("||");
  };
  const validGrants = reconciliationGrants.filter((grant) => upper(grant.status) === "VALID");
  const grantResults = validGrants.map((grant) => {
    const evidence = Array.isArray(grant.evidence) ? grant.evidence.filter(isRecord) : [];
    const reasons: string[] = [];
    const languages = Array.isArray(grant.languages) ? grant.languages.map(upper) : [];
    const territories = Array.isArray(grant.territories) ? grant.territories.map(upper) : [];
    const start = timestamp(grant.window_start);
    const end = timestamp(grant.window_end);
    const languageMatches = Boolean(titleLanguage) && languages.includes(titleLanguage);
    const worldwide = territories.some((value) => ["WORLDWIDE", "GLOBAL", "ALL", "*"].includes(value));
    const nonExclusive = upper(grant.exclusivity) === "NON_EXCLUSIVE";
    const validDates = Number.isFinite(start) && Number.isFinite(end) && end > start && end > now.getTime();

    if (!titleLanguage) reasons.push("Title language is missing.");
    if (!languageMatches) reasons.push("Grant language does not match the title language.");
    if (!worldwide) reasons.push("Worldwide territory is not granted.");
    if (!nonExclusive) reasons.push("Non-exclusive rights are not confirmed.");
    if (!validDates) reasons.push("Grant dates are missing, invalid, or expired.");

    const conflicts = evidence.filter((entry) =>
      /conflict|unresolved|contradict|must not be used/.test(evidenceText(entry)),
    );
    const conflictingGrantRecords = reconciliationGrants.filter((other) =>
      other.id !== grant.id && scopeSnapshot(other) !== scopeSnapshot(grant),
    );
    if (conflicts.length || conflictingGrantRecords.length) {
      reasons.push("Rights evidence contains an unresolved conflict or verification blocker.");
    }

    const acceptedDocument = (kind: "agreement" | "ownership") => input.documents.find((document) => {
      const referenced = evidence.some((entry) => kind === "agreement"
        ? entry.documentId === document.document_id || entry.agreementDocumentId === document.document_id || entry.agreementReference === document.document_id
        : entry.documentId === document.document_id || entry.ownershipDocumentId === document.document_id || entry.ownershipReference === document.document_id);
      const typeMatch = kind === "agreement"
        ? ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT", "EXECUTED_DISTRIBUTION_AGREEMENT"].includes(upper(document.evidence_type)) &&
          ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT", "EXECUTED_DISTRIBUTION_AGREEMENT"].includes(upper(document.document_type))
        : ["OWNERSHIP_CHAIN_OF_TITLE", "CHAIN_OF_TITLE"].includes(upper(document.evidence_type)) &&
          ["OWNERSHIP_CHAIN_OF_TITLE", "CHAIN_OF_TITLE"].includes(upper(document.document_type));
      return referenced && typeMatch && upper(document.status) === "VERIFIED" &&
        Boolean(document.verified_at) && !document.revoked_at &&
        upper(document.legal_review_decision) === "ACCEPTED_AS_EVIDENCE" &&
        upper(document.legal_review_source_kind) === "CREATOR_DOCUMENT";
    });
    const agreement = acceptedDocument("agreement");
    const ownership = acceptedDocument("ownership");
    const documentsVerified = Boolean(agreement && ownership);
    if (!agreement) reasons.push("Executed agreement is not linked to this grant, verified and legally accepted as evidence.");
    if (!ownership) reasons.push("Ownership chain is not linked to this grant, verified and legally accepted as evidence.");

    const termsEntries = evidence
      .map((entry) => entry.commercialTerms)
      .filter(isRecord);
    const canonicalTerms = termsEntries[0];
    const termsKey = (terms: Record<string, unknown>) => [
      Number(terms.rightsOwnerSharePct), Number(terms.distributorSharePct),
      upper(terms.exploitationModel), String(terms.agreementVersion ?? "").trim(),
    ].join("|");
    const termsConsistent = termsEntries.length > 0 && new Set(termsEntries.map(termsKey)).size === 1;
    const ownerShare = canonicalTerms ? Number(canonicalTerms.rightsOwnerSharePct) : Number.NaN;
    const distributorShare = canonicalTerms ? Number(canonicalTerms.distributorSharePct) : Number.NaN;
    const termsComplete = Boolean(canonicalTerms && upper(canonicalTerms.exploitationModel) &&
      String(canonicalTerms.agreementVersion ?? "").trim());
    const sharesValid = Number.isFinite(ownerShare) && Number.isFinite(distributorShare) &&
      ownerShare >= 0 && distributorShare >= 0 && ownerShare + distributorShare === 100;
    const tvodRequired = upper(canonicalTerms?.exploitationModel) === "TVOD";
    const standardLoopSplit = ownerShare === 80 && distributorShare === 20;
    const commercialTermsVerified = termsConsistent && termsComplete && sharesValid && tvodRequired && standardLoopSplit;
    if (!termsEntries.length) reasons.push("Commercial terms are not recorded against the grant.");
    else if (!termsConsistent) reasons.push("Commercial terms conflict across recorded evidence.");
    if (!termsComplete) reasons.push("Exploitation model or agreement version is missing from commercial terms.");
    if (!tvodRequired) reasons.push("Loop exploitation model must be TVOD.");
    if (!standardLoopSplit) reasons.push("Loop commercial split must be exactly 80% rights holder / 20% Loop.");
    if (!sharesValid) reasons.push("Commercial shares are incomplete or do not total 100%.");

    const ownerAcceptedLicense = input.licenses.find((license) =>
      license.rights_grant_id === grant.id && Boolean(license.owner_accepted_at) &&
      Boolean(license.agreement_document_id) && license.agreement_document_id === agreement?.document_id);
    const ownerAccepted = Boolean(ownerAcceptedLicense);
    const matchingLicense = ownerAcceptedLicense &&
      ["APPROVED", "AUTHORIZED"].includes(upper(ownerAcceptedLicense.status))
      ? ownerAcceptedLicense
      : undefined;
    const licenseApproved = Boolean(matchingLicense?.approved_at && matchingLicense?.approved_by);
    if (!ownerAccepted) reasons.push("No owner consent is recorded for a title licence linked to this grant and executed agreement.");
    else if (!matchingLicense) reasons.push("The owner-accepted title licence has not received independent licence approval.");
    if (matchingLicense) {
      if (!licenseApproved) reasons.push("Independent legal approval of the owner-accepted licence is incomplete.");
      if (!matchingLicense.effective_at || timestamp(matchingLicense.effective_at) !== start)
        reasons.push("Licence start date does not match the grant.");
      if (!matchingLicense.expires_at || timestamp(matchingLicense.expires_at) !== end)
        reasons.push("Licence end date does not match the grant.");
      if (Number(matchingLicense.rights_owner_share_percent) !== ownerShare ||
          Number(matchingLicense.distributor_share_percent) !== distributorShare)
        reasons.push("Approved licence commercial terms do not match the grant evidence.");
      if (!canonicalTerms?.agreementVersion || matchingLicense.agreement_version !== canonicalTerms.agreementVersion)
        reasons.push("Agreement version does not match the grant evidence.");
      if (upper(matchingLicense.approved_rights_model) !== "DIGITAL_NON_EXCLUSIVE" ||
          upper(matchingLicense.approved_term_type) !== "FIXED_TERM" ||
          upper(matchingLicense.approved_third_party_distribution_policy) !== "BRIDGE_APPROVAL_REQUIRED")
        reasons.push("Approved licence scope or third-party distribution policy is incomplete.");
    }

    const reviewerApproved =
      upper(input.legal?.status) === "APPROVED" &&
      legalGrantIds.includes(grant.id) &&
      upper(input.legal?.reviewer_role) === "LEGAL_REVIEWER" &&
      input.legal?.reviewer_email_verified === true;
    if (!reviewerApproved) reasons.push("Independent legal reviewer approval is not recorded for this exact grant.");

    const evidenceVerified = languageMatches && worldwide && nonExclusive && validDates &&
      documentsVerified && commercialTermsVerified && conflicts.length === 0;
    return {
      grantId: grant.id,
      ready: reasons.length === 0 && evidenceVerified && ownerAccepted && licenseApproved && reviewerApproved,
      evidenceVerified,
      ownerAccepted,
      reviewerApproved,
      reasons,
    };
  });

  const selected = grantResults.find((result) => result.ready);
  const blockers = validGrants.length
    ? grantResults.flatMap((result) => result.reasons)
    : ["No VALID rights grant exists."];
  return {
    ready: Boolean(selected),
    status: selected ? "READY" as const : "PENDING" as const,
    grantId: selected?.grantId ?? null,
    reasons: selected ? [] : [...new Set(blockers)],
    reviewerApproved: grantResults.some((result) => result.reviewerApproved),
    evidenceVerified: grantResults.some((result) => result.evidenceVerified),
    ownerAccepted: grantResults.some((result) => result.ownerAccepted),
    grants: grantResults,
  };
}
