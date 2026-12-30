/**
 * Investor deal lifecycle for Crayons Bridge.
 *
 * An enquiry is only an expression of interest. It never creates an
 * investment, transfers rights, accepts a proposal, or records funding.
 * All transitions are Bridge-mediated and auditable.
 */
export const INVESTOR_DEAL_STAGES = [
  "INTEREST_RECEIVED",
  "DUE_DILIGENCE",
  "PROPOSAL_SUBMITTED",
  "TERM_SHEET_ISSUED",
  "AGREEMENT_PENDING",
  "AGREEMENT_EXECUTED",
  "FUNDING_PENDING",
  "FUNDED",
  "DECLINED",
  "WITHDRAWN",
] as const;

export type InvestorDealStage = (typeof INVESTOR_DEAL_STAGES)[number];

const TRANSITIONS: Readonly<Record<InvestorDealStage, readonly InvestorDealStage[]>> = {
  INTEREST_RECEIVED: ["DUE_DILIGENCE", "DECLINED", "WITHDRAWN"],
  DUE_DILIGENCE: ["PROPOSAL_SUBMITTED", "DECLINED", "WITHDRAWN"],
  PROPOSAL_SUBMITTED: ["TERM_SHEET_ISSUED", "DECLINED", "WITHDRAWN"],
  TERM_SHEET_ISSUED: ["AGREEMENT_PENDING", "DECLINED", "WITHDRAWN"],
  AGREEMENT_PENDING: ["AGREEMENT_EXECUTED", "DECLINED", "WITHDRAWN"],
  AGREEMENT_EXECUTED: ["FUNDING_PENDING", "WITHDRAWN"],
  FUNDING_PENDING: ["FUNDED", "WITHDRAWN"],
  FUNDED: [],
  DECLINED: [],
  WITHDRAWN: [],
};

export type InvestorDealTransitionInput = {
  from: InvestorDealStage;
  to: InvestorDealStage;
  note: string;
  /** Verified evidence reference recorded by Bridge; never a payment action. */
  fundingEvidenceReference?: string | null;
  /** Executed agreement document reference, already checked by Bridge. */
  executedAgreementDocumentId?: string | null;
  /** Actual cleared amount, supplied only after separate reconciliation. */
  verifiedFundingAmountPaise?: number | null;
  /** Super Admin who completed the separate reconciliation. */
  fundingVerifiedBy?: string | null;
};

export function canTransitionInvestorDeal(input: InvestorDealTransitionInput): {
  allowed: boolean;
  reason?: string;
} {
  if (!INVESTOR_DEAL_STAGES.includes(input.from) || !INVESTOR_DEAL_STAGES.includes(input.to)) {
    return { allowed: false, reason: "Unknown investor deal stage." };
  }
  if (!input.note.trim() || input.note.trim().length < 4) {
    return { allowed: false, reason: "A short audit note is required for every stage change." };
  }
  if (!TRANSITIONS[input.from].includes(input.to)) {
    return { allowed: false, reason: `Transition ${input.from} → ${input.to} is not permitted.` };
  }
  if (input.to === "AGREEMENT_EXECUTED" && !input.executedAgreementDocumentId?.trim()) {
    return { allowed: false, reason: "Executed agreement document reference is required." };
  }
  if (input.to === "FUNDED") {
    if (input.from !== "FUNDING_PENDING") {
      return { allowed: false, reason: "Funding can be recorded only after an executed agreement and funding-pending stage." };
    }
    if (!input.executedAgreementDocumentId?.trim()) {
      return { allowed: false, reason: "Executed agreement evidence must already be recorded." };
    }
    if (!input.fundingEvidenceReference?.trim()) {
      return { allowed: false, reason: "Verified funding evidence reference is required." };
    }
    if (typeof input.verifiedFundingAmountPaise !== "number" ||
        !Number.isSafeInteger(input.verifiedFundingAmountPaise) ||
        input.verifiedFundingAmountPaise <= 0) {
      return { allowed: false, reason: "A positive, reconciled funding amount is required." };
    }
    if (!input.fundingVerifiedBy?.trim()) {
      return { allowed: false, reason: "A named Bridge verifier is required for funding reconciliation." };
    }
  }
  if (input.to !== "FUNDED" && (input.fundingEvidenceReference || input.verifiedFundingAmountPaise != null || input.fundingVerifiedBy)) {
    return { allowed: false, reason: "Funding evidence is accepted only when recording the FUNDED stage." };
  }
  return { allowed: true };
}

export function investorDealStageLabel(stage: InvestorDealStage): string {
  return ({
    INTEREST_RECEIVED: "Interest received",
    DUE_DILIGENCE: "Due diligence",
    PROPOSAL_SUBMITTED: "Proposal submitted",
    TERM_SHEET_ISSUED: "Term sheet issued",
    AGREEMENT_PENDING: "Agreement pending",
    AGREEMENT_EXECUTED: "Agreement executed",
    FUNDING_PENDING: "Funding pending",
    FUNDED: "Funding verified",
    DECLINED: "Declined",
    WITHDRAWN: "Withdrawn",
  })[stage];
}

/** Investor can read only their own deal; internal roles use the admin desk. */
export function canInvestorReadDeal(input: {
  accountType: string;
  internalRole: string | null;
  actorUserId: string;
  investorUserId: string;
}): boolean {
  return input.accountType === "investor" &&
    input.internalRole === null &&
    input.actorUserId === input.investorUserId;
}
