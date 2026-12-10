export type CommercialTermsSummary = {
  rightsOwnerSharePct?: number;
  distributorSharePct?: number;
  feePaise?: number;
  notes?: string;
  exploitationModel?: string;
  agreementVersion?: string;
};

export const JANANAM_TITLE_ID = "cb8c141dc72d727a53a4f35d8851e100";
export const JANANAM_AGREEMENT_VERSION = "jananam-digital-nonexclusive-tvod-80-20-v1";

export function validateLoopCommercialTerms(
  titleId: string,
  terms: CommercialTermsSummary | undefined,
  requestedModels?: readonly string[],
): { valid: boolean; reason: string } {
  if (!terms) {
    return { valid: false, reason: "Commercial terms are missing from the matching rights grant." };
  }

  const ownerShare = terms.rightsOwnerSharePct;
  const distributorShare = terms.distributorSharePct;
  const sharesValid =
    typeof ownerShare === "number" && Number.isFinite(ownerShare) && ownerShare >= 0 && ownerShare <= 100 &&
    typeof distributorShare === "number" && Number.isFinite(distributorShare) && distributorShare >= 0 && distributorShare <= 100 &&
    ownerShare + distributorShare === 100;

  if (titleId === JANANAM_TITLE_ID) {
    const valid = sharesValid &&
      ownerShare === 80 &&
      distributorShare === 20 &&
      terms.exploitationModel === "TVOD" &&
      terms.agreementVersion === JANANAM_AGREEMENT_VERSION;
    return {
      valid,
      reason: "Jananam requires its approved 80:20 TVOD commercial terms and matching agreement version.",
    };
  }

  const model = terms.exploitationModel;
  const modelValid = Boolean(model) &&
    ["SVOD", "TVOD", "AVOD", "FREE", "PROMOTIONAL"].includes(model!) &&
    (!requestedModels?.length || requestedModels.includes(model!));
  return {
    valid: sharesValid && modelValid,
    reason: "This title requires its own recorded commercial split (totalling 100%) and a matching approved exploitation model.",
  };
}
