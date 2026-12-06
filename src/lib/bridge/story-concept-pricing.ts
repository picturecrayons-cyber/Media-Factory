export const STORY_CONCEPT_BASE_FEE_PAISE = 149900;

export function calculateStoryConceptCheckoutTotals(taxRatePercent: number) {
  if (!Number.isFinite(taxRatePercent) || taxRatePercent < 0 || taxRatePercent > 100) {
    throw new Error("Invalid Story / Concept tax rate.");
  }
  const subtotalPaise = STORY_CONCEPT_BASE_FEE_PAISE;
  const taxPaise = Math.round(subtotalPaise * taxRatePercent / 100);
  return {
    subtotalPaise,
    taxPaise,
    totalPaise: subtotalPaise + taxPaise,
    taxRatePercent,
  };
}
