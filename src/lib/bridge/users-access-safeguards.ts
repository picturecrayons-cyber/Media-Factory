// Pure safeguards for Users & Access (offline payments + org verification).
// Unit-tested without a database. Offline records are never Razorpay records.

export interface OfflinePaymentInput {
  amountRupees: number;
  gstRupees: number;
  paidOn: string; // YYYY-MM-DD
  paymentReference: string;
  evidenceConfirmed: boolean;
}

export function expectedGstRupees(amountRupees: number): number {
  return Math.round(amountRupees * 0.18);
}

/** Returns an error message, or null when the offline payment may be recorded. */
export function validateOfflinePayment(
  input: OfflinePaymentInput,
  today: string = new Date().toISOString().slice(0, 10),
): string | null {
  if (!Number.isFinite(input.amountRupees) || input.amountRupees <= 0)
    return "Enter a valid amount greater than ₹0.";
  if (!Number.isFinite(input.gstRupees) || input.gstRupees < 0)
    return "Enter a valid GST amount.";
  const expected = expectedGstRupees(input.amountRupees);
  if (Math.abs(input.gstRupees - expected) > 1)
    return `GST must be 18% of the amount (₹${expected.toLocaleString("en-IN")} for ₹${input.amountRupees.toLocaleString("en-IN")}). Fix GST or the amount.`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) return "Enter the paid date.";
  if (input.paidOn > today) return "Paid date cannot be in the future.";
  const ref = input.paymentReference.trim();
  if (ref.length < 4 || ref.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(ref))
    return "Enter the payment reference (bank/UPI/receipt ID, at least 4 characters).";
  if (!input.evidenceConfirmed)
    return "Confirm you checked the payment evidence (bank/UPI/receipt) before marking paid.";
  return null;
}

export interface ExistingPaidPlan {
  planName: string;
  amountPaise: number;
  gstPaise: number;
  paidOn: string;
  paymentReference: string | null;
}

/** Same reference = same payment (idempotent duplicate). Different reference
 *  on an already-paid user = replacement, which needs explicit confirmation. */
export function paidPlanConflict(
  existing: ExistingPaidPlan | null,
  incomingReference: string,
  confirmReplace: boolean,
): string | null {
  if (!existing) return null;
  if (existing.paymentReference && existing.paymentReference === incomingReference.trim())
    return `This payment reference is already recorded for this user (${existing.planName}, paid ${existing.paidOn}). Duplicate not recorded again.`;
  if (!confirmReplace)
    return `This user is already marked paid (${existing.planName}, ₹${Math.round(existing.amountPaise / 100).toLocaleString("en-IN")} + GST, ${existing.paidOn}). Tick "Replace existing paid record" only if this is a genuine correction/new payment.`;
  return null;
}

export const ORG_VERIFICATION_LABELS: Record<string, string> = {
  not_submitted: "Not submitted — no KYC documents yet",
  pending: "Pending review",
  under_review: "Under review",
  verified: "Verified",
  rejected: "Rejected — resubmission required",
};

export function orgVerificationLabel(status: string | null | undefined): string {
  if (!status) return ORG_VERIFICATION_LABELS.not_submitted;
  return ORG_VERIFICATION_LABELS[status] ?? status.replaceAll("_", " ");
}

export const ORG_QUEUE_EMPTY_MESSAGE =
  "No organisation profiles are awaiting review right now. This does not mean every organisation is verified — profiles that have not submitted KYC do not appear in this queue.";
