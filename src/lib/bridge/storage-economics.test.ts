import assert from "node:assert/strict";
import test from "node:test";
import { calculateStorageEconomics, certifyStorageEconomics, type StorageCostInputs } from "./storage-economics.ts";

const assumptions: StorageCostInputs = {
  monthlyPricePaise: 100000,
  includedGb: 100,
  occupancyPercent: 100,
  tierMix: { standardPercent: 70, infrequentPercent: 20, archivePercent: 10 },
  infrequentMonthlyRetrievalPercent: 100,
  archiveMonthlyRestorePercent: 100,
  monthlyEgressGb: 100,
  standardRupeesPerGbMonth: 2.37099,
  infrequentRupeesPerGbMonth: 0.9298,
  archiveRupeesPerGbMonth: 0.241748,
  infrequentRetrievalRupeesPerGb: 0.9298,
  archiveRestoreRupeesPerGb: 1.5,
  egressRupeesPerGb: 1,
  monthlyRequestsMillions: 1,
  requestRupeesPerMillion: 2,
  monthlyComputePaise: 2000,
  monthlyDatabasePaise: 1000,
  monthlyBackupReplicationPaise: 1000,
  monthlySecurityMonitoringPaise: 1000,
  monthlySupportOperationsPaise: 5000,
  paymentFeeBasisPoints: 200,
  paymentFixedFeePaise: 0,
  contingencyBasisPoints: 1000,
  minimumContributionMarginBasisPoints: 2000,
};

test("storage economics includes tier storage, retrieval, restore, egress and all operating costs", () => {
  const result = calculateStorageEconomics(assumptions);
  assert.equal(result.storedGbByTier.standardGb, 70);
  assert.equal(result.storedGbByTier.infrequentGb, 20);
  assert.equal(result.storedGbByTier.archiveGb, 10);
  assert.ok(result.costBreakdownPaise.ociStorage > 0);
  assert.ok(result.costBreakdownPaise.infrequentRetrievalAndArchiveRestore > 0);
  assert.ok(result.costBreakdownPaise.networkEgress > 0);
  assert.ok(result.costBreakdownPaise.compute > 0);
  assert.ok(result.costBreakdownPaise.database > 0);
  assert.ok(result.costBreakdownPaise.backupAndReplication > 0);
  assert.ok(result.costBreakdownPaise.securityAndMonitoring > 0);
  assert.ok(result.costBreakdownPaise.supportAndOperations > 0);
  assert.ok(result.costBreakdownPaise.paymentProcessing > 0);
  assert.ok(result.costBreakdownPaise.contingency > 0);
  assert.equal(result.gatePassed, true);
});

test("worst-case stress scenarios must independently pass the contribution margin floor", () => {
  const result = certifyStorageEconomics(assumptions, [
    { name: "full occupancy and full retrieval", occupancyPercent: 100,
      infrequentMonthlyRetrievalPercent: 100, archiveMonthlyRestorePercent: 100, monthlyEgressGb: 100 },
    { name: "egress surge", occupancyPercent: 100,
      infrequentMonthlyRetrievalPercent: 100, archiveMonthlyRestorePercent: 100, monthlyEgressGb: 1000 },
  ]);
  assert.equal(result.gatePassed, false);
  assert.equal(result.scenarios[1]?.result.gatePassed, false);
});

test("negative contribution or margin below configured floor fails closed", () => {
  const result = calculateStorageEconomics({
    ...assumptions,
    monthlyPricePaise: 1000,
    minimumContributionMarginBasisPoints: 5000,
  });
  assert.ok(result.contributionMarginPaise < 0);
  assert.equal(result.gatePassed, false);
});

test("tier mix must total exactly 100 percent", () => {
  assert.throws(() => calculateStorageEconomics({
    ...assumptions,
    tierMix: { standardPercent: 60, infrequentPercent: 20, archivePercent: 10 },
  }), /STORAGE_TIER_MIX_MUST_TOTAL_100_PERCENT/);
});

test("a stress certification cannot be issued without at least one stress case", () => {
  assert.throws(() => certifyStorageEconomics(assumptions, []), /AT_LEAST_ONE_STORAGE_STRESS_SCENARIO_REQUIRED/);
});
