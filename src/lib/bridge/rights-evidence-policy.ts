export type GrantCommercialTerms = {
  rightsOwnerSharePct?: number;
  distributorSharePct?: number;
  exploitationModel?: string;
  agreementVersion?: string;
};

export type GrantEvidenceEntry = {
  type?: string;
  documentId?: string;
  agreementReference?: string;
  ownershipReference?: string;
  commercialTerms?: GrantCommercialTerms;
};

export type RightsEvidenceDocument = {
  document_id: string;
  evidence_type: string;
  document_type: string;
  status: string;
  verified_at: string | Date | null;
  revoked_at: string | Date | null;
  legal_review_decision: string | null;
  legal_reviewer_user_id: string | null;
  owner_user_id: string | null;
  created_by: string | null;
};

export type RightsGrantSnapshot = {
  id: string;
  status: string;
  territories: unknown;
  languages: unknown;
  media: unknown;
  window_start: string | Date | null;
  window_end: string | Date | null;
  exclusivity: string;
  evidence: GrantEvidenceEntry[] | null;
};

function values(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim().toUpperCase().replace(/\s+/g, "_")).filter(Boolean)
    : [];
}

function dateValue(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function stableTerms(terms: GrantCommercialTerms | undefined): string {
  if (!terms) return "";
  return JSON.stringify({
    rightsOwnerSharePct: terms.rightsOwnerSharePct ?? null,
    distributorSharePct: terms.distributorSharePct ?? null,
    exploitationModel: terms.exploitationModel?.trim().toUpperCase() ?? null,
    agreementVersion: terms.agreementVersion?.trim() ?? null,
  });
}

function grantSignature(grant: RightsGrantSnapshot): string {
  const terms = (grant.evidence ?? []).filter((entry) => entry.commercialTerms).map((entry) => stableTerms(entry.commercialTerms));
  return JSON.stringify({
    territories: values(grant.territories).sort(),
    languages: values(grant.languages).sort(),
    media: values(grant.media).sort(),
    windowStart: dateValue(grant.window_start),
    windowEnd: dateValue(grant.window_end),
    exclusivity: grant.exclusivity.trim().toUpperCase(),
    terms: [...new Set(terms)].sort(),
  });
}

/**
 * Approval gate for a Bridge rights grant. This validates evidence provenance and
 * title scope; it deliberately does not infer ownership or commercial terms.
 */
export function assessRightsGrantApproval(input: {
  titleLanguage: string;
  grant: RightsGrantSnapshot;
  documents: RightsEvidenceDocument[];
  siblingGrants: RightsGrantSnapshot[];
  now?: Date;
}) {
  const { titleLanguage, grant, documents, siblingGrants } = input;
  const now = input.now ?? new Date();
  const blockers: string[] = [];
  const titleLanguageKey = titleLanguage.trim().toUpperCase();
  const grantLanguages = values(grant.languages);
  if (!titleLanguageKey || !(grantLanguages.includes(titleLanguageKey) || grantLanguages.some((value) => ["ALL", "*"].includes(value)))) {
    blockers.push("The rights grant language does not cover the canonical title language.");
  }

  const start = dateValue(grant.window_start);
  const end = dateValue(grant.window_end);
  if (start === null || end === null || end <= start || end <= now.getTime()) {
    blockers.push("A valid, explicit, unexpired rights window is required.");
  }
  if (!values(grant.territories).length) blockers.push("An explicit rights territory is required.");
  if (!["EXCLUSIVE", "NON_EXCLUSIVE"].includes(grant.exclusivity.trim().toUpperCase())) {
    blockers.push("A recognized exclusivity term is required.");
  }

  const evidence = Array.isArray(grant.evidence) ? grant.evidence : [];
  const agreement = evidence.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId?.trim());
  const ownership = evidence.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId?.trim());

  const verifyDocument = (
    entry: GrantEvidenceEntry | undefined,
    expectedTypes: string[],
    label: string,
  ) => {
    if (!entry?.documentId) {
      blockers.push(`A title-linked executed ${label} document is required; a text reference is not proof.`);
      return;
    }
    const document = documents.find((item) => item.document_id === entry.documentId);
    if (!document || !expectedTypes.includes(document.evidence_type) || !expectedTypes.includes(document.document_type)) {
      blockers.push(`The attached ${label} document is not linked to this title with the required evidence type.`);
      return;
    }
    if (document.status !== "VERIFIED" || !document.verified_at || document.revoked_at) {
      blockers.push(`The attached ${label} document is not currently verified and active.`);
    }
    if (document.legal_review_decision !== "ACCEPTED_AS_EVIDENCE") {
      blockers.push(`The attached ${label} document has not been independently accepted by Legal.`);
    }
    if (
      !document.legal_reviewer_user_id ||
      document.legal_reviewer_user_id === document.owner_user_id ||
      document.legal_reviewer_user_id === document.created_by
    ) {
      blockers.push(`The ${label} evidence review is missing or not independent of its owner/uploader.`);
    }
  };

  verifyDocument(agreement, ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"], "executed agreement");
  verifyDocument(ownership, ["OWNERSHIP_CHAIN_OF_TITLE"], "ownership chain-of-title");

  const termSnapshots = [...new Set(evidence.filter((entry) => entry.commercialTerms).map((entry) => stableTerms(entry.commercialTerms)))];
  if (termSnapshots.length !== 1) {
    blockers.push("Commercial terms are missing or conflict across the grant evidence.");
  } else {
    const terms = evidence.find((entry) => entry.commercialTerms)?.commercialTerms;
    const ownerShare = terms?.rightsOwnerSharePct;
    const distributorShare = terms?.distributorSharePct;
    if (
      !Number.isInteger(ownerShare) || !Number.isInteger(distributorShare) ||
      (ownerShare as number) < 0 || (distributorShare as number) < 0 ||
      (ownerShare as number) + (distributorShare as number) !== 100
    ) blockers.push("A complete, internally consistent revenue split totaling 100% is required.");
    if (!terms?.exploitationModel?.trim()) blockers.push("The exploitation model must be explicitly recorded.");
    if (!terms?.agreementVersion?.trim()) blockers.push("The executed agreement version must be identified.");
  }

  const overlaps = (left: RightsGrantSnapshot, right: RightsGrantSnapshot) => {
    const intersects = (a: string[], b: string[], wildcard: string[] = []) =>
      a.some((value) => wildcard.includes(value) || b.includes(value) || b.some((other) => wildcard.includes(other)));
    const territoryOverlap = intersects(values(left.territories), values(right.territories), ["WORLDWIDE", "GLOBAL", "ALL", "*"]);
    const languageOverlap = intersects(values(left.languages), values(right.languages), ["ALL", "*"]);
    const modelTokens = new Set(["TVOD", "SVOD", "AVOD", "FAST", "FREE", "PROMOTIONAL", "EST", "VOD", "PPV"]);
    const broadDestinationTokens = new Set(["OTT", "STREAMING", "ALL", "*"]);
    const leftMedia = values(left.media);
    const rightMedia = values(right.media);
    const leftModels = leftMedia.filter((value) => modelTokens.has(value));
    const rightModels = rightMedia.filter((value) => modelTokens.has(value));
    const modelOverlap = !leftModels.length || !rightModels.length ||
      intersects(leftModels, rightModels, ["ALL", "*"]);
    const leftBroadDestination = leftMedia.some((value) => broadDestinationTokens.has(value));
    const rightBroadDestination = rightMedia.some((value) => broadDestinationTokens.has(value));
    const leftDestinations = leftMedia.filter((value) => !modelTokens.has(value) && value !== "DIGITAL" && !broadDestinationTokens.has(value));
    const rightDestinations = rightMedia.filter((value) => !modelTokens.has(value) && value !== "DIGITAL" && !broadDestinationTokens.has(value));
    const destinationOverlap = leftBroadDestination || rightBroadDestination ||
      Boolean(leftDestinations.length && rightDestinations.length && intersects(leftDestinations, rightDestinations));
    const mediaOverlap = modelOverlap && destinationOverlap;
    const leftStart = dateValue(left.window_start) ?? Number.NEGATIVE_INFINITY;
    const leftEnd = dateValue(left.window_end) ?? Number.POSITIVE_INFINITY;
    const rightStart = dateValue(right.window_start) ?? Number.NEGATIVE_INFINITY;
    const rightEnd = dateValue(right.window_end) ?? Number.POSITIVE_INFINITY;
    const timeOverlap = leftStart < rightEnd && rightStart < leftEnd;
    return territoryOverlap && languageOverlap && mediaOverlap && timeOverlap;
  };
  const currentTerms = [...new Set(evidence.filter((entry) => entry.commercialTerms).map((entry) => stableTerms(entry.commercialTerms)))].sort().join("|");
  for (const sibling of siblingGrants) {
    if (!["VALID", "DRAFT", "PENDING_APPROVAL"].includes(sibling.status.trim().toUpperCase())) continue;
    if (!overlaps(grant, sibling)) continue;
    const siblingTerms = [...new Set((sibling.evidence ?? []).filter((entry) => entry.commercialTerms).map((entry) => stableTerms(entry.commercialTerms)))].sort().join("|");
    if (
      grant.exclusivity.trim().toUpperCase() === "EXCLUSIVE" ||
      sibling.exclusivity.trim().toUpperCase() === "EXCLUSIVE" ||
      (currentTerms && siblingTerms && currentTerms !== siblingTerms)
    ) {
      blockers.push("An overlapping title/territory/language/media grant has conflicting exclusivity or commercial terms; reconcile the immutable grant records before approval.");
      break;
    }
  }

  const references = new Set(evidence.map((entry) => entry.agreementReference?.trim()).filter((value): value is string => Boolean(value)));
  for (const reference of references) {
    const related = siblingGrants.filter((item) =>
      ["VALID", "DRAFT", "PENDING_APPROVAL"].includes(item.status.trim().toUpperCase()) &&
      (item.evidence ?? []).some((entry) => entry.agreementReference?.trim() === reference),
    );
    if (related.length) {
      const signature = grantSignature(grant);
      if (related.some((item) => grantSignature(item) !== signature)) {
        blockers.push("The same agreement reference is reused with conflicting scope, dates, exclusivity or commercial terms; reconcile all immutable grant records first.");
      } else {
        blockers.push("The same agreement reference is attached to multiple grant records; reconcile the duplicate records before approval.");
      }
    }
  }

  return { eligible: blockers.length === 0, blockers };
}
