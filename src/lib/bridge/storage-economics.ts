/**
 * Storage plan unit-economics model.
 *
 * All vendor and operating inputs must be evidenced by Finance before use.
 * Prices are ex-tax; GST/tax is collected and accounted separately, never
 * treated as platform revenue. This calculator does not activate plans.
 */
export type StorageTierMix = {
  standardPercent: number;
  infrequentPercent: number;
  archivePercent: number;
};

export type StorageCostInputs = {
  monthlyPricePaise: number;
  includedGb: number;
  occupancyPercent: number;
  tierMix: StorageTierMix;
  infrequentMonthlyRetrievalPercent: number;
  archiveMonthlyRestorePercent: number;
  monthlyEgressGb: number;
  // OCI rates expressed as rupees per GB-month / GB retrieved.
  standardRupeesPerGbMonth: number;
  infrequentRupeesPerGbMonth: number;
  archiveRupeesPerGbMonth: number;
  infrequentRetrievalRupeesPerGb: number;
  archiveRestoreRupeesPerGb: number;
  egressRupeesPerGb: number;
  // Request charges are supplied as rupees per million requests.
  monthlyRequestsMillions: number;
  requestRupeesPerMillion: number;
  monthlyComputePaise: number;
  monthlyDatabasePaise: number;
  monthlyBackupReplicationPaise: number;
  monthlySecurityMonitoringPaise: number;
  monthlySupportOperationsPaise: number;
  paymentFeeBasisPoints: number;
  paymentFixedFeePaise: number;
  contingencyBasisPoints: number;
  minimumContributionMarginBasisPoints: number;
};

export type StorageStressScenario = {
  name: string;
  occupancyPercent: number;
  infrequentMonthlyRetrievalPercent: number;
  archiveMonthlyRestorePercent: number;
  monthlyEgressGb: number;
};

export type StorageEconomicsResult = {
  monthlyPricePaise: number;
  storedGbByTier: { standardGb: number; infrequentGb: number; archiveGb: number };
  costBreakdownPaise: Record<string, number>;
  totalMonthlyCostPaise: number;
  contributionMarginPaise: number;
  contributionMarginBasisPoints: number;
  minimumMarginBasisPoints: number;
  gatePassed: boolean;
};

const finiteNonNegative = (name: string, value: number) => {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`INVALID_STORAGE_ECONOMICS_INPUT:${name}`);
  }
};

const toPaise = (rupees: number) => Math.ceil(rupees * 100);

function validateInputs(input: StorageCostInputs) {
  for (const [name, value] of Object.entries(input)) {
    if (typeof value === "number") finiteNonNegative(name, value);
  }
  const mix = input.tierMix;
  for (const [name, value] of Object.entries(mix)) finiteNonNegative(name, value);
  if (Math.abs(mix.standardPercent + mix.infrequentPercent + mix.archivePercent - 100) > 0.000001) {
    throw new Error("STORAGE_TIER_MIX_MUST_TOTAL_100_PERCENT");
  }
  if (input.monthlyPricePaise <= 0 || input.includedGb <= 0) {
    throw new Error("STORAGE_PRICE_AND_CAPACITY_MUST_BE_POSITIVE");
  }
  if (input.occupancyPercent > 100 ||
      input.infrequentMonthlyRetrievalPercent > 100 ||
      input.archiveMonthlyRestorePercent > 100 ||
      input.paymentFeeBasisPoints > 10000 ||
      input.contingencyBasisPoints > 10000 ||
      input.minimumContributionMarginBasisPoints > 10000) {
    throw new Error("STORAGE_ECONOMICS_PERCENTAGE_OUT_OF_RANGE");
  }
}

export function calculateStorageEconomics(
  input: StorageCostInputs,
  scenario: Pick<StorageStressScenario,
    "occupancyPercent" | "infrequentMonthlyRetrievalPercent" |
    "archiveMonthlyRestorePercent" | "monthlyEgressGb"> = input,
): StorageEconomicsResult {
  validateInputs(input);
  for (const [name, value] of Object.entries({\n    occupancyPercent: scenario.occupancyPercent,\n    infrequentMonthlyRetrievalPercent: scenario.infrequentMonthlyRetrievalPercent,\n    archiveMonthlyRestorePercent: scenario.archiveMonthlyRestorePercent,\n    monthlyEgressGb: scenario.monthlyEgressGb,\n  })) finiteNonNegative(name, value);
  if (scenario.occupancyPercent > 100 ||
      scenario.infrequentMonthlyRetrievalPercent > 100 ||
      scenario.archiveMonthlyRestorePercent > 100) {
    throw new Error("STORAGE_STRESS_PERCENTAGE_OUT_OF_RANGE");
  }

  const occupiedGb = input.includedGb * scenario.occupancyPercent / 100;
  const standardGb = occupiedGb * input.tierMix.standardPercent / 100;
  const infrequentGb = occupiedGb * input.tierMix.infrequentPercent / 100;
  const archiveGb = occupiedGb * input.tierMix.archivePercent / 100;
  const infrequentRetrievedGb = infrequentGb * scenario.infrequentMonthlyRetrievalPercent / 100;
  const archiveRestoredGb = archiveGb * scenario.archiveMonthlyRestorePercent / 100;

  const storage = toPaise(
    standardGb * input.standardRupeesPerGbMonth +
    infrequentGb * input.infrequentRupeesPerGbMonth +
    archiveGb * input.archiveRupeesPerGbMonth,
  );
  const retrieval = toPaise(
    infrequentRetrievedGb * input.infrequentRetrievalRupeesPerGb +
    archiveRestoredGb * input.archiveRestoreRupeesPerGb,
  );
  const egress = toPaise(scenario.monthlyEgressGb * input.egressRupeesPerGb);
  const requests = toPaise(input.monthlyRequestsMillions * input.requestRupeesPerMillion);
  const paymentFees = Math.ceil(
    input.monthlyPricePaise * input.paymentFeeBasisPoints / 10000,
  ) + input.paymentFixedFeePaise;

  const beforeContingency = [
    storage, retrieval, egress, requests,
    input.monthlyComputePaise, input.monthlyDatabasePaise,
    input.monthlyBackupReplicationPaise, input.monthlySecurityMonitoringPaise,
    input.monthlySupportOperationsPaise, paymentFees,
  ].reduce((sum, value) => sum + value, 0);
  const contingency = Math.ceil(beforeContingency * input.contingencyBasisPoints / 10000);
  const total = beforeContingency + contingency;
  const contribution = input.monthlyPricePaise - total;
  const marginBps = Math.floor(contribution * 10000 / input.monthlyPricePaise);

  return {
    monthlyPricePaise: input.monthlyPricePaise,
    storedGbByTier: {
      standardPercent: standardGb,
      infrequentPercent: infrequentGb,
      archivePercent: archiveGb,
    },
    costBreakdownPaise: {
      ociStorage: storage,
      infrequentRetrievalAndArchiveRestore: retrieval,
      networkEgress: egress,
      requests: requests,
      compute: input.monthlyComputePaise,
      database: input.monthlyDatabasePaise,
      backupAndReplication: input.monthlyBackupReplicationPaise,
      securityAndMonitoring: input.monthlySecurityMonitoringPaise,
      supportAndOperations: input.monthlySupportOperationsPaise,
      paymentProcessing: paymentFees,
      contingency,
    },
    totalMonthlyCostPaise: total,
    contributionMarginPaise: contribution,
    contributionMarginBasisPoints: marginBps,
    minimumMarginBasisPoints: input.minimumContributionMarginBasisPoints,
    gatePassed: contribution > 0 && marginBps >= input.minimumContributionMarginBasisPoints,
  };
}

export function certifyStorageEconomics(
  input: StorageCostInputs,
  scenarios: StorageStressScenario[],
) {
  if (scenarios.length === 0) {
    throw new Error("AT_LEAST_ONE_STORAGE_STRESS_SCENARIO_REQUIRED");
  }
  const results = scenarios.map((scenario) => ({
    name: scenario.name,
    result: calculateStorageEconomics(input, scenario),
  }));
  const baseline = calculateStorageEconomics(input);
  return {
    baseline,
    scenarios: results,
    gatePassed: baseline.gatePassed && results.every((item) => item.result.gatePassed),
  };
}
