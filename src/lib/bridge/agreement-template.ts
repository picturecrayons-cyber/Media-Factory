// Loop TVOD licence agreement template (pure, testable).
// Unresolved commercial/legal terms are explicit [CONFIRM: ...] placeholders.
// A draft containing placeholders can be prepared and reviewed, but the
// server refuses to send it to the owner or accept a signature on it.

export const AGREEMENT_VERSION = "jananam-digital-nonexclusive-tvod-80-20-v1";

export type AgreementTerms = {
  filmTitle: string;
  filmLanguage: string;
  filmYear?: string | null;
  ownerName: string; // rights owner / licensor legal name
  ownerEntity?: string | null; // banner / company, if different
  ownerEmail?: string | null;
  territory: string; // default WORLDWIDE
  exclusivity: "NON_EXCLUSIVE";
  rightsOwnerSharePct: number; // default 80, must be confirmed
  distributorSharePct: number; // default 20
  windowStart?: string | null; // ISO date
  windowEnd?: string | null;
  rentPricePaise: number; // default 9900 = ₹99 / 48h
  rentWindowHours: number; // default 48
  existingLicencesNote?: string | null; // e.g. prior OTT licence scope
  chainOfTitleNote?: string | null;
  confirmations: string[]; // unresolved items, rendered as [CONFIRM]
};

export function unresolvedConfirmations(terms: AgreementTerms): string[] {
  const items = [...(terms.confirmations ?? [])];
  if (!terms.ownerName?.trim() || terms.ownerName.includes("[CONFIRM"))
    items.push("Rights owner legal name");
  if (!terms.windowStart) items.push("Licence window start date");
  if (!terms.windowEnd) items.push("Licence window end date");
  if (terms.rightsOwnerSharePct + terms.distributorSharePct !== 100)
    items.push("Revenue split must total 100%");
  return [...new Set(items)];
}

export function hasPlaceholders(text: string): boolean {
  return text.includes("[CONFIRM");
}

function money(paise: number): string {
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
}

export function buildAgreementText(terms: AgreementTerms): string {
  const confirm = unresolvedConfirmations(terms);
  const licensor = terms.ownerEntity?.trim()
    ? `${terms.ownerName} (${terms.ownerEntity})`
    : terms.ownerName;
  const lines = [
    `# Crayons Loop TVOD Licence Agreement`,
    ``,
    `Agreement version: ${AGREEMENT_VERSION}`,
    `Status: DRAFT — not effective until signed by the rights owner and approved by Bridge legal review.`,
    ``,
    `## Parties`,
    `- Licensor (rights owner): ${licensor}${terms.ownerEmail ? ` <${terms.ownerEmail}>` : ""}`,
    `- Licensee: StreamVista OPC Pvt Ltd, operating Crayons Bridge and Crayons Loop ("Bridge/Loop").`,
    ``,
    `## Film`,
    `- Title: ${terms.filmTitle}`,
    `- Language: ${terms.filmLanguage}${terms.filmYear ? ` · Year: ${terms.filmYear}` : ""}`,
    ``,
    `## Licence grant`,
    `The Licensor grants Bridge/Loop a ${terms.exclusivity === "NON_EXCLUSIVE" ? "non-exclusive" : terms.exclusivity} licence to offer the Film on Crayons Loop as transactional video on demand (TVOD rental) in the territory: ${terms.territory}, in the ${terms.filmLanguage} language version supplied.`,
    ``,
    `## Term`,
    `- Window start: ${terms.windowStart ?? "[CONFIRM: licence window start date]"}`,
    `- Window end: ${terms.windowEnd ?? "[CONFIRM: licence window end date]"}`,
    `The licence is effective only within this window. Either party may terminate for material breach with written notice and a reasonable cure period; rentals already sold remain honoured for their rental window.`,
    ``,
    `## Commercial terms`,
    `- Consumer rent price: ${money(terms.rentPricePaise)} per ${terms.rentWindowHours}-hour rental window, unless changed by mutual written agreement.`,
    `- Revenue split of Net Receipts: ${terms.rightsOwnerSharePct}% to the Licensor / ${terms.distributorSharePct}% to Loop.${confirm.some((c) => c.toLowerCase().includes("split")) ? ` [CONFIRM: split ${terms.rightsOwnerSharePct}:${terms.distributorSharePct} is the agreed split]` : ""}`,
    `- "Net Receipts" means amounts actually collected for rentals of the Film, less applicable taxes, payment-gateway fees, refunds and chargebacks.`,
    `- Bridge will provide rental/receipt reporting in the owner dashboard and settle the Licensor share against reconciled statements. No payout is implied before reconciliation of refunds, fees and tax.`,
    ``,
    `## Owner warranties`,
    `The Licensor warrants that: (a) it owns or controls the rights granted here, including a complete chain of title for the Film; (b) no prior licence, assignment or encumbrance conflicts with this grant${terms.existingLicencesNote ? ` — existing licences disclosed: ${terms.existingLicencesNote}` : ""}; (c) it is authorised to sign for the rights owner; and (d) the supplied master and artwork may lawfully be exhibited as licensed here.`,
    terms.chainOfTitleNote ? `Chain-of-title note: ${terms.chainOfTitleNote}` : `Chain-of-title documents: [CONFIRM: chain-of-title document/reference attached or to be attached]`,
    ``,
    `## Other terms`,
    `- This licence does not transfer ownership of the Film. All rights not expressly granted are reserved.`,
    `- Bridge may suspend listing if a rights, legal or QC issue arises, and will notify the Licensor.`,
    `- Governing law: India. Disputes are subject to the jurisdiction of courts in India.`,
    `- Electronic acceptance recorded in Crayons Bridge (typed name, confirmation, timestamp and audit record) is the parties' agreed record of signing. Legal enforceability review remains each party's responsibility.`,
    ``,
    `## Items to confirm before signing`,
    ...(confirm.length ? confirm.map((c) => `- [CONFIRM: ${c}]`) : [`- None. All terms confirmed.`]),
    ``,
    `Signed for the Licensor: ______________________  Date: ____________`,
    `Accepted for StreamVista OPC Pvt Ltd: ______________________  Date: ____________`,
  ];
  return lines.join("\n");
}

// Known slate defaults. Only facts supplied by the founder/records; every
// unresolved term stays an explicit confirmation item.
export const SLATE_AGREEMENT_DEFAULTS: Record<string, Partial<AgreementTerms>> = {
  "Jananam 1947 Pranayam Thudarunnu": {
    filmLanguage: "Malayalam",
    filmYear: "2024",
    ownerName: "[CONFIRM: rights owner legal name]",
    ownerEmail: "picturecrayons@gmail.com",
    confirmations: [
      "Rights owner legal name and signing authority",
      "Executed-agreement basis / prior manoramaMAX MoU and SBS/SPI draft status",
      "Licence window start and end dates",
      "Split 80:20 is the agreed split",
    ],
  },
  "Pranayam 1947": {
    filmLanguage: "Telugu",
    filmYear: "2024",
    ownerName: "CRAYONS PICTURES",
    ownerEmail: "picturecrayons@gmail.com",
    existingLicencesNote:
      "Aha/Arha licence (Mar 2025) recorded; its scope versus Loop TVOD is unverified. Recorded references AGR-PRN1947-WW-01 / OWN-PRN1947-DOC-01 are unverified.",
    confirmations: [
      "Telugu-language scope (existing VALID grant record says Malayalam — conflict)",
      "Split: 80:20 or 79:21 (records conflict)",
      "Window: 2026-11-29 to 2031-11-29 or one year (records conflict)",
      "Aha/Arha licence does not block Loop TVOD",
    ],
  },
  "Malayalakkara Residency": {
    filmLanguage: "Malayalam",
    filmYear: "2014",
    ownerName: "K. Mathew",
    ownerEntity: "New Darsan Creations",
    chainOfTitleNote:
      "Master distribution mandate referenced but chain of title is not formalised/cleared.",
    confirmations: [
      "Chain of title formalised and document/reference attached",
      "Licence window start and end dates",
      "Split 80:20 is the agreed split",
      "Owner signing authority for New Darsan Creations",
    ],
  },
};

export function defaultTermsForTitle(titleName: string, language?: string | null): AgreementTerms {
  const known = SLATE_AGREEMENT_DEFAULTS[titleName] ?? {};
  return {
    filmTitle: titleName,
    filmLanguage: known.filmLanguage ?? language ?? "[CONFIRM: film language]",
    filmYear: known.filmYear ?? null,
    ownerName: known.ownerName ?? "[CONFIRM: rights owner legal name]",
    ownerEntity: known.ownerEntity ?? null,
    ownerEmail: known.ownerEmail ?? null,
    territory: "WORLDWIDE",
    exclusivity: "NON_EXCLUSIVE",
    rightsOwnerSharePct: 80,
    distributorSharePct: 20,
    windowStart: null,
    windowEnd: null,
    rentPricePaise: 9900,
    rentWindowHours: 48,
    existingLicencesNote: known.existingLicencesNote ?? null,
    chainOfTitleNote: known.chainOfTitleNote ?? null,
    confirmations: known.confirmations ?? ["Licence window start and end dates", "Split 80:20 is the agreed split"],
  };
}
