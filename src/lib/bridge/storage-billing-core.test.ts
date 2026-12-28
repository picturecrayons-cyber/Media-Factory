import assert from "node:assert/strict";
import test from "node:test";
import {
  STORAGE_GIB_BYTES,
  STORAGE_TIB_BYTES,
  calculateAverageStoredBytes,
  calculateDepositBalance,
  calculateInvoiceTotals,
  calculateStorageChargePaise,
  calculateTransferChargePaise,
  canAutoCollectInvoice,
  refundableDepositAmount,
  storageActivationAllowed,
  usageAlertLevel,
} from "./storage-billing-core.ts";

test("storage billing uses average daily usage, not month-end peak", () => {
  const daily = [STORAGE_TIB_BYTES, 0, STORAGE_TIB_BYTES, 0];
  assert.equal(calculateAverageStoredBytes(daily, 4), STORAGE_TIB_BYTES / 2);
  assert.equal(calculateStorageChargePaise(daily, 120_000), 60_000);
});

test("storage billing rejects incomplete daily measurements", () => {
  assert.throws(() => calculateAverageStoredBytes([100, 200], 3), /complete set/);
});

test("transfer charge uses GiB units and rounds up to the next paisa", () => {
  assert.equal(calculateTransferChargePaise(STORAGE_GIB_BYTES, 100), 100);
  assert.equal(calculateTransferChargePaise(1, 100), 1);
});

test("invoice GST is calculated in integer paise", () => {
  assert.deepEqual(calculateInvoiceTotals(10_001, 1800), {
    subtotalPaise: 10_001,
    gstPaise: 1_801,
    totalPaise: 11_802,
  });
});

test("deposit ledger keeps refundable deposit separate from service revenue", () => {
  assert.equal(calculateDepositBalance([
    { entryType: "DEPOSIT_RECEIVED", amountPaise: 500_000 },
    { entryType: "DEPOSIT_HOLD", amountPaise: 50_000 },
    { entryType: "DEPOSIT_RELEASE", amountPaise: 50_000 },
    { entryType: "DEPOSIT_REFUND", amountPaise: 100_000 },
  ]), 400_000);
});

test("automatic collection fails closed above spending, mandate, or AFA limits", () => {
  const base = { amountPaise: 100_000, monthlySpendLimitPaise: 200_000, mandateMaxAmountPaise: 150_000, mandateConfirmed: true };
  assert.equal(canAutoCollectInvoice(base), true);
  assert.equal(canAutoCollectInvoice({ ...base, amountPaise: 200_000 }), false);
  assert.equal(canAutoCollectInvoice({ ...base, mandateConfirmed: false }), false);
  assert.equal(canAutoCollectInvoice({ ...base, amountPaise: 1_600_000, monthlySpendLimitPaise: 2_000_000, mandateMaxAmountPaise: 2_000_000 }), false);
});

test("storage activation requires accepted quote, deposit, mandate and provider verification", () => {
  const base = { quoteAccepted: true, depositBalancePaise: 500_000, depositRequiredPaise: 500_000, mandateConfirmed: true, providerProvisioningVerified: true };
  assert.equal(storageActivationAllowed(base), true);
  assert.equal(storageActivationAllowed({ ...base, providerProvisioningVerified: false }), false);
  assert.equal(storageActivationAllowed({ ...base, depositBalancePaise: 499_999 }), false);
});

test("deposit refund is blocked until account closure and all obligations are settled", () => {
  assert.equal(refundableDepositAmount({ accountStatus: "CLOSED", depositBalancePaise: 500_000, unpaidInvoiceCount: 0, contractualObligationsSettled: true }), 500_000);
  assert.throws(() => refundableDepositAmount({ accountStatus: "CLOSING", depositBalancePaise: 500_000, unpaidInvoiceCount: 0, contractualObligationsSettled: true }), /account closure/);
  assert.throws(() => refundableDepositAmount({ accountStatus: "CLOSED", depositBalancePaise: 500_000, unpaidInvoiceCount: 1, contractualObligationsSettled: true }), /account closure/);
});

test("usage alerts trigger at 70, 85 and 100 percent", () => {
  assert.equal(usageAlertLevel(69, 100), null);
  assert.equal(usageAlertLevel(70, 100), 70);
  assert.equal(usageAlertLevel(85, 100), 85);
  assert.equal(usageAlertLevel(100, 100), 100);
  assert.equal(usageAlertLevel(1, 0), null);
});
