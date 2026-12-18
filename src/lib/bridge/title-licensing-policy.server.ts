/**
 * Private title eligibility and commercial terms for the digital TVOD workflow.
 * This module must only be dynamically loaded from server handlers.
 */
export const DEFAULT_DIGITAL_LICENSE = {
  scope: "DIGITAL_DISTRIBUTION",
  exclusivity: "NON_EXCLUSIVE",
  rightsHolderSharePercent: 80,
  loopSharePercent: 20,
  agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
} as const;

const APPROVED_LOOP_TVOD_TITLE_IDS = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);

export function isApprovedLoopTvodTitle(titleId: string) {
  return APPROVED_LOOP_TVOD_TITLE_IDS.has(titleId);
}

export function assertApprovedLoopTvodTitle(titleId: string) {
  if (!isApprovedLoopTvodTitle(titleId)) {
    throw new Error("This title is not eligible for the approved digital TVOD licence workflow");
  }
}

export function ownerNotificationMessage() {
  return `Bridge has prepared a non-exclusive digital TVOD licence proposal with ${dollar}{DEFAULT_DIGITAL_LICENSE.rightsHolderSharePercent}% rights-holder share and ${dollar}{DEFAULT_DIGITAL_LICENSE.loopSharePercent}% Crayons Loop share of eligible TVOD receipts, subject to the executed agreement's definition of Net Receipts and applicable tax, refund and payment-fee adjustments. Review the exact title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge approval remains separate.`;
}

export function commercialSummary(rightsHolderShare: number, loopShare: number) {
  return `${dollar}{Number(rightsHolderShare)}% rights-holder share / ${dollar}{Number(loopShare)}% Crayons Loop share`;
}
