/**
 * Paid Story / Concept submission credits for creator accounts.
 *
 * Pure, dependency-free logic so it can be unit-tested without a database
 * and shared by the server functions. Studio accounts keep their existing
 * (unpaid) access; independent creators pay per submission.
 *
 * PRICE: single config point. `STORY_CONCEPT_CREATOR_FEE_PAISE` (server env)
 * overrides the preview default of ₹499. The default is PENDING Abijith's
 * confirmation — do not scatter hardcoded amounts elsewhere; always read
 * the fee through storyConceptCreatorFeePaise() on the server and pass the
 * resulting amount to the client. The client never sets the price.
 */

export const STORY_CONCEPT_PAYMENT_PURPOSE = "story_concept_submission";

/** Preview default: ₹499 per submission. Pending Abijith's confirmation. */
export const STORY_CONCEPT_CREATOR_FEE_DEFAULT_PAISE = 49_900;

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

/** True while the fee is still the unconfirmed preview default. */
export function storyConceptFeePendingConfirmation(
  env: Record<string, string | undefined> = typeof process !== "undefined"
    ? process.env
    : {},
): boolean {
  return !env.STORY_CONCEPT_CREATOR_FEE_PAISE?.trim();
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

export function creditStatusAfterSubmission(
  status: StoryConceptCreditStatus,
): StoryConceptCreditStatus {
  return status === "available" ? "consumed" : status;
}
