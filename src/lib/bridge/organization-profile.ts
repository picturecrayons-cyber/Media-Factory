// Organisation / billing profile: pure validation, masking and completeness.
//
// A creator/studio/cinema-owner account is a person signing in; the
// organisation (banner / production house / proprietorship / company) is the
// legal party that signs licence agreements, receives invoices and revenue
// statements, and gets paid. This module holds the shared rules so the
// server, the Account page and tests all agree. It must stay free of server
// imports so it can be unit-tested directly.

export const ENTITY_TYPES = [
  "individual",
  "proprietorship",
  "partnership",
  "llp",
  "private_limited",
  "public_limited",
  "trust",
  "society",
  "other",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  individual: "Individual",
  proprietorship: "Proprietorship",
  partnership: "Partnership firm",
  llp: "LLP",
  private_limited: "Private limited company",
  public_limited: "Public limited company",
  trust: "Trust",
  society: "Society",
  other: "Other",
};

export const ORGANIZATION_DOCUMENT_TYPES = [
  "GST_CERTIFICATE",
  "PAN_CARD",
  "INCORPORATION_OR_REGISTRATION",
  "SIGNATORY_ID",
  "CANCELLED_CHEQUE",
  "OTHER",
] as const;
export type OrganizationDocumentType = (typeof ORGANIZATION_DOCUMENT_TYPES)[number];

export const ORGANIZATION_DOCUMENT_LABELS: Record<OrganizationDocumentType, string> = {
  GST_CERTIFICATE: "GST certificate",
  PAN_CARD: "PAN card",
  INCORPORATION_OR_REGISTRATION: "Incorporation / registration certificate",
  SIGNATORY_ID: "Authorised signatory ID",
  CANCELLED_CHEQUE: "Cancelled cheque / bank proof",
  OTHER: "Other document",
};

export type OrganizationProfileInput = {
  bannerName: string;
  entityType: EntityType;
  legalName: string;
  signatoryName: string;
  signatoryRole: string;
  registeredAddress: string;
  state: string;
  pinCode: string;
  phone: string;
  billingEmail: string;
  gstRegistered: boolean;
  gstin: string;
  pan: string;
  registrationNumber: string;
  payoutAccountHolder: string;
  payoutAccountNumber: string;
  payoutAccountNumberConfirm: string;
  payoutIfsc: string;
  payoutBankName: string;
  payoutBranch: string;
  payoutUpi: string;
  /** Explicit re-confirmation required whenever payout bank details change. */
  payoutChangeConfirmed: boolean;
};

export const EMPTY_ORGANIZATION_PROFILE: OrganizationProfileInput = {
  bannerName: "",
  entityType: "proprietorship",
  legalName: "",
  signatoryName: "",
  signatoryRole: "",
  registeredAddress: "",
  state: "",
  pinCode: "",
  phone: "",
  billingEmail: "",
  gstRegistered: false,
  gstin: "",
  pan: "",
  registrationNumber: "",
  payoutAccountHolder: "",
  payoutAccountNumber: "",
  payoutAccountNumberConfirm: "",
  payoutIfsc: "",
  payoutBankName: "",
  payoutBranch: "",
  payoutUpi: "",
  payoutChangeConfirmed: false,
};

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PIN_RE = /^[1-9][0-9]{5}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UPI_RE = /^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}$/;

export function normalizeGstin(value: string): string {
  return value.trim().toUpperCase().replace(/[\s-]/g, "");
}
export function normalizePan(value: string): string {
  return value.trim().toUpperCase().replace(/[\s-]/g, "");
}
export function normalizeIfsc(value: string): string {
  return value.trim().toUpperCase().replace(/\s/g, "");
}
export function normalizeAccountNumber(value: string): string {
  return value.trim().replace(/[\s-]/g, "");
}

export function isValidGstin(value: string): boolean {
  return GSTIN_RE.test(normalizeGstin(value));
}
export function isValidPan(value: string): boolean {
  return PAN_RE.test(normalizePan(value));
}
export function isValidIfsc(value: string): boolean {
  return IFSC_RE.test(normalizeIfsc(value));
}

/** Mask all but the last 4 characters. Never log or return the full value. */
export function maskTail(value: string | null | undefined, visible = 4): string | null {
  const clean = (value ?? "").trim();
  if (!clean) return null;
  if (clean.length <= visible) return "•".repeat(clean.length);
  return `${"•".repeat(Math.max(4, clean.length - visible))}${clean.slice(-visible)}`;
}
export function maskPan(value: string | null | undefined): string | null {
  const clean = normalizePan(value ?? "");
  if (!clean) return null;
  return `${clean.slice(0, 2)}•••${clean.slice(-2)}`;
}
export function maskGstin(value: string | null | undefined): string | null {
  const clean = normalizeGstin(value ?? "");
  if (!clean) return null;
  return `${clean.slice(0, 2)}••••••••••${clean.slice(-3)}`;
}

export type OrganizationVerificationStatus =
  | "not_submitted"
  | "pending"
  | "verified"
  | "rejected";

export type OrganizationProfileRecord = {
  organizationId: string | null;
  bannerName: string | null;
  entityType: EntityType | null;
  legalName: string | null;
  signatoryName: string | null;
  signatoryRole: string | null;
  registeredAddress: string | null;
  state: string | null;
  pinCode: string | null;
  phone: string | null;
  billingEmail: string | null;
  gstRegistered: boolean;
  gstinMasked: string | null;
  panMasked: string | null;
  registrationNumber: string | null;
  payoutAccountHolder: string | null;
  payoutAccountNumberMasked: string | null;
  payoutIfsc: string | null;
  payoutBankName: string | null;
  payoutBranch: string | null;
  payoutUpiMasked: string | null;
  verificationStatus: OrganizationVerificationStatus;
  updatedAt: string | null;
};

export type CompletenessItem = { key: string; label: string; done: boolean };
export type OrganizationCompleteness = {
  agreement: CompletenessItem[];
  invoice: CompletenessItem[];
  payout: CompletenessItem[];
  agreementReady: boolean;
  invoiceReady: boolean;
  payoutReady: boolean;
};

function item(key: string, label: string, done: boolean): CompletenessItem {
  return { key, label, done };
}

/**
 * What is still missing before (a) a licence agreement can name this party,
 * (b) an invoice / revenue statement can be issued to it, and (c) revenue
 * can be paid out. Browsing/submitting is never blocked by this; it is a
 * checklist shown inline and prompted at agreement/invoice/payout time.
 */
export function organizationCompleteness(
  profile: OrganizationProfileRecord | null,
): OrganizationCompleteness {
  const p = profile;
  const agreement = [
    item("legal_name", "Legal name of the organisation / banner", Boolean(p?.legalName)),
    item("entity_type", "Entity type (proprietorship, company, …)", Boolean(p?.entityType)),
    item("signatory", "Authorised signatory name and role", Boolean(p?.signatoryName && p?.signatoryRole)),
    item("address", "Registered address with state and PIN", Boolean(p?.registeredAddress && p?.state && p?.pinCode)),
  ];
  const invoice = [
    item("legal_name", "Legal name for the invoice header", Boolean(p?.legalName)),
    item("address", "Billing address with state and PIN", Boolean(p?.registeredAddress && p?.state && p?.pinCode)),
    item("billing_email", "Billing email for invoices and statements", Boolean(p?.billingEmail)),
    item(
      "gst",
      "GSTIN, or confirm not GST registered",
      Boolean(p && (!p.gstRegistered || p.gstinMasked)),
    ),
  ];
  const payout = [
    item("pan", "PAN for TDS / payout records", Boolean(p?.panMasked)),
    item("bank", "Bank account holder, number and IFSC", Boolean(p?.payoutAccountHolder && p?.payoutAccountNumberMasked && p?.payoutIfsc)),
    item("gst_status", "GST status confirmed", Boolean(p && (!p.gstRegistered || p.gstinMasked))),
  ];
  const ready = (items: CompletenessItem[]) => items.every((i) => i.done);
  return {
    agreement,
    invoice,
    payout,
    agreementReady: ready(agreement),
    invoiceReady: ready(invoice),
    payoutReady: ready(payout),
  };
}

/** Validate a save. Returns human-readable errors; empty means valid. */
export function validateOrganizationProfile(
  input: OrganizationProfileInput,
  opts: { payoutAlreadyOnFile: boolean; gstinAlreadyOnFile?: boolean; draft?: boolean },
): string[] {
  const errors: string[] = [];
  const required: Array<[keyof OrganizationProfileInput, string]> = [
    ["bannerName", "Banner / production house name"],
    ["legalName", "Legal name"],
    ["signatoryName", "Authorised signatory name"],
    ["signatoryRole", "Authorised signatory role"],
    ["registeredAddress", "Registered address"],
    ["state", "State"],
    ["pinCode", "PIN code"],
    ["phone", "Phone"],
    ["billingEmail", "Billing email"],
  ];
  if (!opts.draft) {
    for (const [key, label] of required) {
      if (!String(input[key] ?? "").trim()) errors.push(`${label} is required`);
    }
  }
  if (!ENTITY_TYPES.includes(input.entityType)) errors.push("Select a valid entity type");
  if (input.pinCode.trim() && !PIN_RE.test(input.pinCode.trim()))
    errors.push("PIN code must be 6 digits");
  if (input.billingEmail.trim() && !EMAIL_RE.test(input.billingEmail.trim()))
    errors.push("Billing email is not a valid email address");
  if (input.phone.trim() && input.phone.replace(/\D/g, "").length < 10)
    errors.push("Phone number looks too short");

  if (input.gstRegistered) {
    // Blank GSTIN on a later save means "keep the one on file" (the UI only
    // ever sees it masked), so it is only required when none is stored.
    if (!input.gstin.trim() && !opts.gstinAlreadyOnFile)
      errors.push("GSTIN is required when GST registered");
    else if (input.gstin.trim() && !isValidGstin(input.gstin))
      errors.push("GSTIN format is invalid (15 characters)");
  } else if (input.gstin.trim() && !isValidGstin(input.gstin)) {
    errors.push("GSTIN format is invalid (15 characters)");
  }
  // GSTIN embeds the PAN in characters 3–12; a mismatch is almost always a typo.
  if (isValidGstin(input.gstin) && isValidPan(input.pan)) {
    if (normalizeGstin(input.gstin).slice(2, 12) !== normalizePan(input.pan))
      errors.push("GSTIN does not contain the PAN entered — check both numbers");
  }
  if (input.pan.trim() && !isValidPan(input.pan))
    errors.push("PAN format is invalid (e.g. ABCDE1234F)");

  const needsRegistration = ["llp", "private_limited", "public_limited"].includes(input.entityType);
  if (!opts.draft && needsRegistration && !input.registrationNumber.trim())
    errors.push("CIN / LLP registration number is required for this entity type");

  const account = normalizeAccountNumber(input.payoutAccountNumber);
  const confirm = normalizeAccountNumber(input.payoutAccountNumberConfirm);
  // A blank account number with one already on file means "keep it": holder
  // / IFSC / bank edits are allowed without re-entering the full number.
  const payoutTouched = Boolean(account);
  if (payoutTouched) {
    {
      if (!input.payoutAccountHolder.trim()) errors.push("Bank account holder name is required");
      if (!/^[0-9]{6,20}$/.test(account)) errors.push("Bank account number must be 6–20 digits");
      if (account && account !== confirm)
        errors.push("Bank account number and confirmation do not match");
      if (!isValidIfsc(input.payoutIfsc)) errors.push("IFSC format is invalid (e.g. SBIN0123456)");
      if (opts.payoutAlreadyOnFile && !input.payoutChangeConfirmed)
        errors.push("Confirm the payout bank change to continue");
    }
  }
  if (input.payoutUpi.trim() && !UPI_RE.test(input.payoutUpi.trim()))
    errors.push("UPI ID format is invalid");
  return errors;
}


/**
 * Founder-confirmed association (2026-12-20): the verified Super Admin
 * account below is the authorised organisation owner of the EXISTING
 * StreamVista OPC Pvt Ltd organisation, subject to documentary
 * verification. This only identifies the candidate; the server still
 * requires exactly one existing active organisation with that legal name
 * and never creates a duplicate organisation or approves legal/financial
 * details.
 */
export const STREAMVISTA_LEGAL_NAME = "STREAMVISTA OPC PVT LTD";
export const STREAMVISTA_AUTHORISED_OWNER_EMAIL = "streamvistaltd@gmail.com";

export function isStreamVistaAuthorisedOwnerCandidate(actor: {
  email: string;
  internalRole: string | null;
  emailVerified: boolean;
}): boolean {
  return (
    actor.emailVerified &&
    actor.internalRole === "super_admin" &&
    actor.email.trim().toLowerCase() === STREAMVISTA_AUTHORISED_OWNER_EMAIL
  );
}

export type OrganizationAssociation = {
  organizationId: string;
  legalName: string;
  role: "owner";
  /** invited = associated, documentary verification still required. */
  status: "invited" | "active";
};

/** Documents needed before documentary verification can be completed. */
export function requiredOrganizationDocuments(
  profile: Pick<OrganizationProfileRecord, "entityType" | "gstRegistered"> | null,
): OrganizationDocumentType[] {
  const docs: OrganizationDocumentType[] = ["PAN_CARD", "SIGNATORY_ID", "CANCELLED_CHEQUE"];
  if (
    profile?.entityType &&
    ["llp", "private_limited", "public_limited", "partnership", "trust", "society"].includes(
      profile.entityType,
    )
  ) {
    docs.unshift("INCORPORATION_OR_REGISTRATION");
  }
  if (profile?.gstRegistered) docs.push("GST_CERTIFICATE");
  return docs;
}

export type OrganizationWorkflowStep = {
  key: string;
  label: string;
  state: "done" | "next" | "waiting";
};

/**
 * One clear next step at a time. Account verification and organisation
 * verification are separate; a saved draft is not a submission, and an
 * association is not documentary approval.
 */
export function organizationWorkflowSteps(opts: {
  profile: OrganizationProfileRecord | null;
  association: OrganizationAssociation | null;
  documents: readonly { documentType: string; status: string }[];
}): OrganizationWorkflowStep[] {
  const { profile, association, documents } = opts;
  const completeness = organizationCompleteness(profile);
  const profileComplete =
    completeness.agreementReady && completeness.invoiceReady && completeness.payoutReady;
  const required = requiredOrganizationDocuments(profile);
  const latestByType = new Map<string, string>();
  for (const doc of documents) {
    if (!latestByType.has(doc.documentType)) latestByType.set(doc.documentType, doc.status);
  }
  const documentsUploaded = required.every((type) => {
    const status = latestByType.get(type);
    return status === "PENDING_REVIEW" || status === "VERIFIED";
  });
  const submitted = profile?.verificationStatus === "pending" || profile?.verificationStatus === "verified";
  const verified = profile?.verificationStatus === "verified" && association?.status === "active";

  const raw: Array<[string, string, boolean]> = [
    [
      "association",
      association
        ? `Associated as authorised owner of ${association.legalName} (documentary verification pending)`
        : "Associate the account with the existing organisation",
      Boolean(association),
    ],
    ["profile", "Complete legal, billing and payout details (draft can be saved)", profileComplete],
    ["documents", "Upload incorporation, PAN, signatory ID and bank proof", documentsUploaded],
    ["submit", "Submit for documentary verification", submitted],
    ["verified", "Organisation verified", verified],
  ];
  let nextAssigned = false;
  return raw.map(([key, label, done]) => {
    if (done) return { key, label, state: "done" as const };
    if (!nextAssigned) {
      nextAssigned = true;
      return { key, label, state: "next" as const };
    }
    return { key, label, state: "waiting" as const };
  });
}

/**
 * Party block for a licence agreement / proposal. Only non-sensitive legal
 * identity fields — never PAN, GSTIN, bank or document details.
 */
export function agreementPartyBlock(profile: OrganizationProfileRecord | null) {
  if (!profile?.legalName) return null;
  return {
    legalName: profile.legalName,
    bannerName: profile.bannerName,
    entityType: profile.entityType,
    entityTypeLabel: profile.entityType ? ENTITY_TYPE_LABELS[profile.entityType] : null,
    signatoryName: profile.signatoryName,
    signatoryRole: profile.signatoryRole,
    registeredAddress: profile.registeredAddress,
    state: profile.state,
    pinCode: profile.pinCode,
  };
}

/**
 * Header for an invoice / revenue statement issued to this organisation.
 * GSTIN is included because it must appear on a tax invoice; it is only
 * ever returned to the account owner and internal finance/admin roles.
 */
export function billingHeader(
  profile: (OrganizationProfileRecord & { gstin?: string | null }) | null,
) {
  if (!profile?.legalName) return null;
  return {
    legalName: profile.legalName,
    bannerName: profile.bannerName,
    registeredAddress: profile.registeredAddress,
    state: profile.state,
    pinCode: profile.pinCode,
    billingEmail: profile.billingEmail,
    gstRegistered: profile.gstRegistered,
    gstin: profile.gstRegistered ? (profile.gstin ?? null) : null,
  };
}

/** Who may see an organisation profile at all. Buyers/investors/public: never. */
export function canViewOrganizationProfile(
  actor: { userId: string; accountType: string; internalRole: string | null },
  ownerUserId: string,
): boolean {
  if (actor.userId === ownerUserId) return true;
  return actor.internalRole === "super_admin" || actor.internalRole === "admin" || actor.internalRole === "finance";
}

export function canEditOrganizationProfile(
  actor: { userId: string; accountType: string; internalRole: string | null },
  ownerUserId: string,
): boolean {
  if (actor.userId === ownerUserId)
    return actor.accountType === "independent_creator" || actor.accountType === "studio";
  return actor.internalRole === "super_admin";
}
