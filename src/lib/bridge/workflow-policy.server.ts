/**
 * Server-only commercial and publication policy helpers.
 * Do not import this module from React components or route UI.
 */
export function publicationIsActive(status: string | undefined, start: string | null, end: string | null, now = Date.now()) {
  return ["authorized", "live"].includes((status ?? "").toLowerCase())
    && Boolean(start && end)
    && new Date(start ?? "").getTime() <= now
    && new Date(end ?? "").getTime() > now;
}

export function validateLoopLicenseRequest(data: {
  territories: string[];
  windowStart: string;
  windowEnd: string;
}) {
  if (data.territories.length !== 1 || data.territories[0] !== "WORLDWIDE") {
    throw new Error("The approved digital distribution licence requires WORLDWIDE territory.");
  }
  if (new Date(data.windowEnd) <= new Date(data.windowStart) || new Date(data.windowEnd) <= new Date()) {
    throw new Error("The approved digital distribution licence requires a future, ordered term.");
  }
}

export function loopLicenseExclusivity() {
  return "NON_EXCLUSIVE" as const;
}

export function formatCommercialSummary(terms: { rightsOwnerSharePct?: number; distributorSharePct?: number } | null | undefined) {
  if (!terms || !Number.isFinite(Number(terms.rightsOwnerSharePct)) || !Number.isFinite(Number(terms.distributorSharePct))) return undefined;
  return `${Number(terms.rightsOwnerSharePct)}% rights holder / ${Number(terms.distributorSharePct)}% distributor`;
}

export function producerSharePaise(amount: number, sharePct: number) {
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isInteger(sharePct) || sharePct < 0 || sharePct > 100) {
    throw new Error("Invalid revenue calculation");
  }
  return Number((BigInt(amount) * BigInt(sharePct)) / 100n);
}

export function summarizeGrantEvidence(records: any[] | null | undefined, documents: any[] = []) {
  const entries = records ?? [];
  const agreement = entries.find((entry) => entry.agreementReference?.trim());
  const ownership = entries.find((entry) => entry.ownershipReference?.trim());
  const declaration = entries.find((entry) => entry.declarationReference?.trim());
  const agreementDocument = documents.find((document) =>
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type) &&
    document.status === "VERIFIED" && !document.revoked_at
  );
  const ownershipDocument = documents.find((document) =>
    document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE" &&
    document.status === "VERIFIED" && !document.revoked_at
  );
  const commercialTerms = entries.find((entry) => entry.commercialTerms)?.commercialTerms;
  return {
    entries: entries.map((entry) => {
      const { commercialTerms: entryTerms, ...safeEntry } = entry;
      return {
        ...safeEntry,
        commercialSummary: formatCommercialSummary(entryTerms),
        exploitationModel: entryTerms?.exploitationModel,
      };
    }),
    agreementReference: agreement?.agreementReference?.trim() ?? agreementDocument?.document_id ?? "",
    ownershipReference: ownership?.ownershipReference?.trim() ?? ownershipDocument?.document_id ?? "",
    declarationReference: declaration?.declarationReference?.trim() ?? "",
    agreementDocument,
    ownershipDocument,
    commercialSummary: formatCommercialSummary(commercialTerms),
    exploitationModel: commercialTerms?.exploitationModel,
  };
}
