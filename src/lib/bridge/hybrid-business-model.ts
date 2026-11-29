/**
 * Approved commercial terms for the Crayons Bridge hybrid business model.
 * Amounts are stored in paise. Optional service fulfilment remains separately gated.
 */
export const HYBRID_BUSINESS_MODEL = Object.freeze({
  finishedFilmSubmissionFeePaise: 0,
  storyConceptSubmissionFeePaise: 0,
  conceptDevelopmentServiceFeePaise: 99_900,
  finishedFilmLicensing: "NEGOTIATED_PER_DEAL" as const,
});

export function formatInrFromPaise(amountPaise: number): string {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 0) {
    throw new Error("Invalid commercial amount");
  }
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amountPaise / 100);
}
