/**
 * Publishing, YouTube-Studio simple (Abijith, 2026-12-28).
 *
 * One clean card per film, one big button. The Super Admin's single
 * "Review & Publish" tap — with two plain confirmations in the sheet —
 * IS the approval. There is no separate approval step anywhere: he is
 * Super Admin / founder / owner / developer (solo operator), and the
 * combined server action records his attestation in the audit log.
 *
 * This module is pure: card-action mapping plus the ordered
 * "exactly one missing thing" preflight evaluation shared by the
 * readiness payload (what the sheet shows) and the combined
 * attest-approve-publish server action (what actually writes).
 * It authorizes nothing by itself and invents no values: a missing
 * record is reported as the one plain missing thing, never faked.
 */

export type OneMissing = {
  code: string;
  message: string;
  fixLabel: string;
  fixHref: string;
};

export type TermsSummary = {
  ownerSharePct: number | null;
  distributorSharePct: number | null;
  termYears: number | null;
  windowStart: string | null;
  windowEnd: string | null;
  languages: string[];
  territories: string[];
  exclusivity: string | null;
  model: string | null;
  rentInr: number | null;
  /** Signed commercial-terms agreement version, as the authorizer validates. */
  agreementVersion: string | null;
};

/** Slate films whose signed term the founder has fixed explicitly. */
export const EXPECTED_TERM_YEARS: Record<string, number> = {
  // Pranayam 1947 — founder chose 80:20 for 5 years (2026-12-25). The
  // Command Centre draft was prefilled with 3 years, so a signed record
  // showing anything but ~5 years is a mismatch to re-sign, never edit.
  f15e0a5385aaf8365f6ad730de747da0: 5,
};

export function isAndaalTitle(name: string | null | undefined): boolean {
  return /\bandaal\b/i.test(name ?? "");
}

export function termYearsFromWindow(
  start: string | Date | null | undefined,
  end: string | Date | null | undefined,
): number | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return ms / (365.2425 * 24 * 60 * 60 * 1000);
}

/** Plain terms line for the sheet, from records only. Nulls stay plain. */
export function termsSummaryLine(terms: TermsSummary | null | undefined): string {
  if (!terms) return "Terms on record: not recorded yet";
  const parts: string[] = [];
  if (terms.ownerSharePct != null && terms.distributorSharePct != null)
    parts.push(`${terms.ownerSharePct}:${terms.distributorSharePct} share`);
  if (terms.termYears != null) parts.push(`${Math.round(terms.termYears * 10) / 10} years`);
  if (terms.territories.length) parts.push(terms.territories.join(", "));
  if (terms.languages.length) parts.push(terms.languages.join(", "));
  if (terms.exclusivity) parts.push(terms.exclusivity.replaceAll("_", "-").toLowerCase());
  parts.push(`${terms.model ?? "TVOD"} rent ${terms.rentInr == null ? "not recorded" : `₹${terms.rentInr}`}`);
  return parts.join(" · ");
}

// ---------------------------------------------------------------- card

export type PublishingCardAction = {
  kind: "checking" | "retry" | "view_loop" | "review_publish";
  label: string;
  disabled: boolean;
  statusLabel: string;
};

/**
 * The one primary button on a film card. Fail closed: while readiness
 * is loading the button is a disabled "Checking…"; on error/missing
 * readiness it is "Retry" — Publish is never offered on unknown state.
 */
export function publishingCardAction(input: {
  queryState: "loading" | "error" | "ready";
  readinessPresent: boolean;
  published: boolean;
  oneMissing: OneMissing | null;
}): PublishingCardAction {
  if (input.queryState === "loading")
    return { kind: "checking", label: "Checking…", disabled: true, statusLabel: "Checking" };
  if (input.queryState === "error" || !input.readinessPresent)
    return { kind: "retry", label: "Retry", disabled: false, statusLabel: "Status unavailable" };
  if (input.published)
    return { kind: "view_loop", label: "View on Loop", disabled: false, statusLabel: "Live on Loop" };
  return {
    kind: "review_publish",
    label: "Review & Publish",
    disabled: false,
    statusLabel: input.oneMissing ? "One step left" : "Ready to publish",
  };
}

// ------------------------------------------------------------- preflight

export type PublishFacts = {
  titleId: string;
  titleName: string;
  titleLanguage: string;
  titleStatus: string;
  allowlisted: boolean;
  alreadyPublished: boolean;
  /** Latest licence that could carry this film to Loop, if any. */
  licence: {
    id: string;
    status: string;
    ownerAccepted: boolean;
    windowStart: string | null;
    windowEnd: string | null;
  } | null;
  terms: TermsSummary | null;
  /** Grant window exactly equals licence window. */
  grantValid: boolean;
  grantWindowMatchesLicence: boolean;
  agreementDocPresent: boolean;
  chainDocPresent: boolean;
  /**
   * Evidence independence problem, plainly worded, or null. Covers a
   * latest evidence decision of REJECTED / REQUEST_CHANGES and a
   * document uploaded by the approver's own account that still needs
   * a different reviewer's acceptance (existing DB trigger rule).
   */
  evidenceProblem: string | null;
  qcPassed: boolean;
  certs: { ott: boolean; packaging: boolean; curation: boolean; delivery: boolean };
  masterPresent: boolean;
  posterPresent: boolean;
};

const LICENSING_READY_STATUSES = [
  "LICENSING_READY",
  "LIVE_FOR_BUYERS",
  "IN_NEGOTIATION",
  "LICENSED",
  "DELIVERED",
];

/**
 * Ordered preflight: returns exactly ONE missing thing (the first),
 * or null when publication may proceed. Order: allowlist/Andaal
 * → signed licence + signed-terms match → agreement document → chain
 * document → evidence independence → title status → QC → the four
 * certifications → assets. QC and certifications must already be complete;
 * a missing one is the next thing with
 * a fix link to the existing surface.
 */
export function evaluatePublishPreflight(facts: PublishFacts): OneMissing | null {
  const licensingHref = `/title/${facts.titleId}?tab=licensing`;
  const titleHref = `/title/${facts.titleId}`;
  const missing = (code: string, message: string, fixLabel: string, fixHref: string): OneMissing => ({
    code,
    message,
    fixLabel,
    fixHref,
  });

  if (facts.alreadyPublished) return null;

  // 1. Allowlist / Andaal — explicit, before anything else.
  if (isAndaalTitle(facts.titleName))
    return missing(
      "andaal_blocked",
      "Andaal is Bridge B2B-only and must never publish on Loop.",
      "Open film",
      titleHref,
    );
  if (!facts.allowlisted)
    return missing(
      "not_allowlisted",
      "This film is not in the approved Loop publishing list.",
      "Open film",
      titleHref,
    );

  // 2. Signed/accepted licence + signed terms match.
  const licence = facts.licence;
  if (!licence || !licence.ownerAccepted)
    return missing(
      "licence_not_signed",
      "The owner has not signed and accepted the Loop licence yet.",
      "Open film licensing",
      licensingHref,
    );
  if (!["APPROVED", "AUTHORIZED"].includes(licence.status))
    return missing(
      "legal_review_pending",
      "Owner acceptance is complete. Independent Legal approval is still pending; publishing is not Legal approval.",
      "Open Legal review",
      "/admin/licensing",
    );
  const terms = facts.terms;
  if (!terms)
    return missing(
      "terms_missing",
      "Licence terms are not recorded yet.",
      "Open film licensing",
      licensingHref,
    );
  const resign = (message: string) =>
    missing("terms_mismatch", message, "Open licensing to re-sign corrected terms", licensingHref);
  if (terms.ownerSharePct !== 80 || terms.distributorSharePct !== 20)
    return resign(
      `Signed share on record is ${terms.ownerSharePct ?? "—"}:${terms.distributorSharePct ?? "—"}, not 80:20. Re-sign corrected terms — the signed record is never edited silently.`,
    );
  if (!terms.territories.includes("WORLDWIDE"))
    return resign(
      `Signed territory on record is ${terms.territories.join(", ") || "not recorded"}, not WORLDWIDE. Re-sign corrected terms.`,
    );
  if (!terms.languages.some((l) => l.toLowerCase() === facts.titleLanguage.toLowerCase()))
    return resign(
      `Signed language on record is ${terms.languages.join(", ") || "not recorded"}, not ${facts.titleLanguage}. Re-sign corrected terms.`,
    );
  if ((terms.exclusivity ?? "").toUpperCase() !== "NON_EXCLUSIVE")
    return resign(
      `Signed exclusivity on record is ${terms.exclusivity ?? "not recorded"}, not non-exclusive. Re-sign corrected terms.`,
    );
  if (
    terms.agreementVersion !== "jananam-digital-nonexclusive-tvod-80-20-v1" &&
    terms.agreementVersion !== "loop-tvod-svod-plan-addendum-v1"
  )
    return resign(
      "Signed commercial terms on record do not cover Loop TVOD 80:20. Re-sign corrected terms.",
    );
  if ((terms.model ?? "").toUpperCase() !== "TVOD" || terms.rentInr !== 99)
    return resign(
      `Signed model on record is ${terms.model ?? "not recorded"} at ${terms.rentInr == null ? "rent not recorded" : `₹${terms.rentInr}`}, not TVOD rent ₹99. Re-sign corrected terms.`,
    );
  const expectedYears = EXPECTED_TERM_YEARS[facts.titleId];
  if (expectedYears != null) {
    const years = terms.termYears;
    if (years == null || Math.abs(years - expectedYears) > 0.15)
      return resign(
        `Signed term on record is ${years == null ? "not recorded" : `${Math.round(years * 10) / 10} years`}, not the agreed ${expectedYears} years. Re-sign corrected terms — the signed record is never edited silently.`,
      );
  }
  if (!facts.grantValid)
    return missing(
      "rights_grant_pending",
      "The linked Bridge rights grant is not VALID yet. Complete Legal review and grant activation first.",
      "Open Legal review",
      "/admin/licensing",
    );
  if (!facts.grantWindowMatchesLicence)
    return resign(
      "The rights-grant window does not match the signed licence window. Re-sign corrected terms so both records agree.",
    );
  if (!licence.windowStart || !licence.windowEnd || new Date(licence.windowEnd) <= new Date())
    return resign("The signed licence window has ended or is not recorded. Re-sign corrected terms.");

  // 3–5. Documents + evidence independence.
  if (!facts.agreementDocPresent)
    return missing(
      "agreement_doc_missing",
      "The verified signed agreement document is missing. The owner must sign/upload it first.",
      "Open film licensing",
      licensingHref,
    );
  if (!facts.chainDocPresent)
    return missing(
      "chain_doc_missing",
      "The verified chain-of-title document is missing. The owner must upload it — a signed agreement warranty alone does not replace it.",
      "Open film documents",
      titleHref,
    );
  if (facts.evidenceProblem)
    return missing("evidence_problem", facts.evidenceProblem, "Open film licensing", licensingHref);

  // 6. The independent Legal review must already have moved the title
  // into a distribution-ready lifecycle state. Publishing never changes it.
  if (!LICENSING_READY_STATUSES.includes(facts.titleStatus)) {
    return missing(
      "title_status",
      `Film status is ${facts.titleStatus.replaceAll("_", " ")}, not distribution-ready yet.`,
      "Open film",
      titleHref,
    );
  }

  // 7. QC — never auto-certified under the attestation.
  if (!facts.qcPassed)
    return missing(
      "qc_missing",
      "QC has not passed for the current master and poster yet.",
      "Open film QC",
      titleHref,
    );

  // 8. Four certifications — never auto-certified under the attestation.
  const certRows: Array<[boolean, string]> = [
    [facts.certs.ott, "OTT preparation"],
    [facts.certs.packaging, "Consumer packaging"],
    [facts.certs.curation, "Editorial curation"],
    [facts.certs.delivery, "Final delivery"],
  ];
  const missingCert = certRows.find(([ok]) => !ok);
  if (missingCert)
    return missing(
      "cert_missing",
      `${missingCert[1]} certification is not recorded yet. Certify it on the existing surface, then come back.`,
      "Open film to certify",
      titleHref,
    );

  // 9. Assets.
  if (!facts.masterPresent)
    return missing("master_missing", "The film master file is missing.", "Open film", titleHref);
  if (!facts.posterPresent)
    return missing("poster_missing", "The poster is missing.", "Open film", titleHref);

  return null;
}
