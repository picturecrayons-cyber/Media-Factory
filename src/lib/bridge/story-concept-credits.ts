/**
 * Paid Story / Concept submission credits for creator accounts.
 *
 * Pure, dependency-free logic so it can be unit-tested without a database
 * and shared by the server functions. Studio accounts keep their existing
 * (unpaid) access; independent creators pay per submission.
 *
 * PRICE: approved commercial price ₹1,499 + applicable GST per submission.
 * The server owns the base price. Tax remains fail-closed until a verified
 * rate and Finance/CA evidence are explicitly configured server-side.
 */

export const STORY_CONCEPT_PAYMENT_PURPOSE = "story_concept_submission";

/** Approved Story / Concept introductory curation price: ₹1,499 per submission + applicable GST. */
export const STORY_CONCEPT_CREATOR_FEE_DEFAULT_PAISE = 149_900;

export function storyConceptCreatorFeePaise(): number {
  return STORY_CONCEPT_CREATOR_FEE_DEFAULT_PAISE;
}

/**
 * Tax is deliberately unavailable by default. Checkout is enabled only
 * after Finance verifies the applicable GST treatment and supplies a
 * server-only rate plus its supporting evidence reference.
 */
export interface StoryConceptTaxConfiguration {
  ready: boolean;
  rateBps: number | null;
  evidenceRef: string | null;
}

export function storyConceptTaxConfiguration(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): StoryConceptTaxConfiguration {
  const rateRaw = env.STORY_CONCEPT_GST_RATE_BPS?.trim();
  const rateBps = rateRaw && /^\d+$/.test(rateRaw) ? Number(rateRaw) : NaN;
  const evidenceRef = env.STORY_CONCEPT_GST_EVIDENCE_REF?.trim() ?? "";
  const verified = env.STORY_CONCEPT_GST_VERIFIED?.trim().toLowerCase() === "true";
  const validRate = Number.isSafeInteger(rateBps) && rateBps >= 0 && rateBps <= 10_000;
  const ready = verified && validRate && evidenceRef.length >= 8;
  return { ready, rateBps: ready ? rateBps : null, evidenceRef: ready ? evidenceRef : null };
}

/** The base price is approved; tax applicability remains separately gated. */
export function storyConceptFeePendingConfirmation(): boolean {
  return false;
}

export function storyConceptTaxPaise(basePaise: number, rateBps: number): number {
  if (!Number.isSafeInteger(basePaise) || basePaise < 0 || !Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 10_000) {
    throw new Error("Invalid Story / Concept tax calculation input");
  }
  return Math.round((basePaise * rateBps) / 10_000);
}

export function formatInrPaise(amountPaise: number): string {
  const rupees = amountPaise / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export type StoryConceptAccessMode =
  | "studio"
  | "internal"
  | "creator_credit"
  | "creator_pay"
  | "forbidden";

export interface StoryConceptAccess {
  mode: StoryConceptAccessMode;
  /** May open the submission form and submit now. */
  canSubmit: boolean;
  /** Must pay (and receive a credit) before submitting. */
  needsPayment: boolean;
  /** A paid credit will be consumed by the next submission. */
  consumesCredit: boolean;
}

/**
 * Who may submit a story/concept, and on what basis.
 * - Studio accounts: unchanged, no payment, no credit.
 * - Internal roles: unchanged staff path, no payment.
 * - Independent creators: one paid credit per submission.
 * - Everyone else (buyer/investor): forbidden.
 */
export function storyConceptAccess(opts: {
  accountType: string;
  internalRole?: string | null;
  creditsAvailable: number;
}): StoryConceptAccess {
  if (opts.internalRole) {
    return { mode: "internal", canSubmit: true, needsPayment: false, consumesCredit: false };
  }
  if (opts.accountType === "studio") {
    return { mode: "studio", canSubmit: true, needsPayment: false, consumesCredit: false };
  }
  if (opts.accountType === "independent_creator") {
    if (opts.creditsAvailable > 0) {
      return {
        mode: "creator_credit",
        canSubmit: true,
        needsPayment: false,
        consumesCredit: true,
      };
    }
    return { mode: "creator_pay", canSubmit: false, needsPayment: true, consumesCredit: false };
  }
  return { mode: "forbidden", canSubmit: false, needsPayment: false, consumesCredit: false };
}

export type StoryConceptCreditStatus = "available" | "consumed" | "refunded";

/**
 * Credit lifecycle. A credit is granted once per captured payment
 * (idempotent on payment_id), persists while `available` (abandoning the
 * form does not lose it), and is consumed exactly once by a submission.
 * Refund handling is a recorded state for Super Admin decisions; there is
 * no automatic refund flow.
 */
export function canConsumeCredit(status: StoryConceptCreditStatus): boolean {
  return status === "available";
}

export interface StoryConceptPaymentState {
  code:
    | "checkout_started"
    | "paid_credit_granted"
    | "paid_credit_missing"
    | "payment_failed"
    | "refunded"
    | "unknown";
  label: string;
  detail: string;
}

/**
 * Concepts-desk truth table. A Razorpay order in `created` is only a
 * checkout that was started — it is NOT a captured payment and must not
 * grant a credit. Credit exists only after captured-payment verification
 * (checkout verify or webhook), exactly once per payment.
 */
export function storyConceptPaymentState(opts: {
  paymentStatus: string | null | undefined;
  creditStatus: string | null | undefined;
}): StoryConceptPaymentState {
  const payment = (opts.paymentStatus ?? "").toLowerCase();
  const credit = (opts.creditStatus ?? "").toLowerCase();
  if (payment === "created" || payment === "attempted" || payment === "authorized") {
    return {
      code: "checkout_started",
      label: "Checkout started — not paid yet",
      detail:
        "No captured payment, so no submission credit is granted. Nothing to reconcile unless Razorpay shows this payment captured.",
    };
  }
  if (payment === "captured" && credit) {
    return {
      code: "paid_credit_granted",
      label: `Paid — credit ${credit}`,
      detail: "Captured payment verified; exactly one submission credit is linked to this payment.",
    };
  }
  if (payment === "captured") {
    return {
      code: "paid_credit_missing",
      label: "Paid — credit missing",
      detail:
        "Captured payment has no linked credit. Reconcile from the Razorpay payment record; do not grant a second credit manually.",
    };
  }
  if (payment === "failed") {
    return {
      code: "payment_failed",
      label: "Payment failed",
      detail: "No credit is granted for a failed payment.",
    };
  }
  if (payment === "refunded" || credit === "refunded") {
    return {
      code: "refunded",
      label: "Refunded",
      detail: "Refund recorded; the linked credit must not be spent.",
    };
  }
  return {
    code: "unknown",
    label: payment ? `Payment ${payment}` : "Payment status unknown",
    detail: "Verify the provider payment status before granting any credit.",
  };
}

/** Story/Concept titles use curation review, never finished-film QC. */
export function isStoryConceptSubmission(
  submissionType: string | null | undefined,
): boolean {
  return submissionType === "story_concept";
}

export const STORY_CONCEPT_QC_MESSAGE =
  "Story / Concept submissions use curation review in the Concepts desk, not finished-film QC. Verified master/poster assets are not required for a concept.";

export function creditStatusAfterSubmission(
  status: StoryConceptCreditStatus,
): StoryConceptCreditStatus {
  return status === "available" ? "consumed" : status;
}
