/**
 * Paid Story / Concept submission credits for creator accounts.
 *
 * Pure, dependency-free logic so it can be unit-tested without a database
 * and shared by the server functions. Studio accounts keep their existing
 * (unpaid) access; independent creators pay per submission.
 *
 * PRICE: single config point. ₹999 per submission, confirmed by Abijith
 * (2026-12-19). `STORY_CONCEPT_CREATOR_FEE_PAISE` (server env) can override
 * it — do not scatter hardcoded amounts elsewhere; always read
 * the fee through storyConceptCreatorFeePaise() on the server and pass the
 * resulting amount to the client. The client never sets the price.
 */

export const STORY_CONCEPT_PAYMENT_PURPOSE = "story_concept_submission";

/** ₹999 per submission, confirmed by Abijith (2026-12-19). */
export const STORY_CONCEPT_CREATOR_FEE_DEFAULT_PAISE = 99_900;

export function storyConceptCreatorFeePaise(
  env: Record<string, string | undefined> = typeof process !== "undefined"
    ? process.env
    : {},
): number {
  const raw = env.STORY_CONCEPT_CREATOR_FEE_PAISE?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 10_000_000) {
      return parsed;
    }
  }
  return STORY_CONCEPT_CREATOR_FEE_DEFAULT_PAISE;
}

/** Price confirmed by Abijith (₹999, 2026-12-19); no longer pending. */
export function storyConceptFeePendingConfirmation(): boolean {
  return false;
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

/**
 * Only independent creators need a credit-balance lookup. Studio/internal
 * accounts submit on their existing access and buyer/investor accounts are
 * forbidden either way, so the access check must not wait on (or fail with)
 * the credits table for them — that query hanging left Studio accounts
 * stuck on "Checking submission access…" with no way forward.
 */
export function storyConceptNeedsCreditLookup(opts: {
  accountType: string;
  internalRole?: string | null;
}): boolean {
  return !opts.internalRole && opts.accountType === "independent_creator";
}

/**
 * Feature availability for the access response. A missing credits table
 * fails closed only for creators who would pay for a credit that cannot be
 * granted; Studio/internal submission does not touch that table.
 */
export function storyConceptAccessEnabled(opts: {
  featureEnabled: boolean;
  needsCreditLookup: boolean;
  creditsTableReady: boolean;
}): boolean {
  return opts.featureEnabled && (!opts.needsCreditLookup || opts.creditsTableReady);
}

/** Bound the client access check so a hung request becomes a retryable error. */
export async function withStoryConceptAccessTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 20_000,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "Checking submission access timed out. Please check your connection and retry.",
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
