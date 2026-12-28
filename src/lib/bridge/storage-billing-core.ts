export const STORAGE_TIB_BYTES = 1024 ** 4;
export const STORAGE_GIB_BYTES = 1024 ** 3;
export const STORAGE_RECURRING_AFA_LIMIT_PAISE = 1_500_000; // ₹15,000; higher debits require additional customer authentication unless separately confirmed eligible.

export type DepositLedgerEntry = {
  entryType: "DEPOSIT_RECEIVED" | "DEPOSIT_REFUND" | "DEPOSIT_ADJUSTMENT" | "DEPOSIT_HOLD" | "DEPOSIT_RELEASE";
  amountPaise: number;
};

export function calculateDepositBalance(entries: DepositLedgerEntry[]): number {
  return entries.reduce((balance, entry) => {
    if (!Number.isSafeInteger(entry.amountPaise) || entry.amountPaise < 0) {
      throw new Error("Deposit ledger contains an invalid amount");
    }
    switch (entry.entryType) {
      case "DEPOSIT_RECEIVED":
      case "DEPOSIT_RELEASE":
      case "DEPOSIT_ADJUSTMENT":
        return balance + entry.amountPaise;
      case "DEPOSIT_REFUND":
      case "DEPOSIT_HOLD":
        return balance - entry.amountPaise;
    }
  }, 0);
}

export function calculateAverageStoredBytes(dailyStoredBytes: number[], expectedDays: number): number {
  if (!Number.isInteger(expectedDays) || expectedDays < 1 || dailyStoredBytes.length !== expectedDays) {
    throw new Error("A complete set of daily storage measurements is required before invoicing");
  }
  if (dailyStoredBytes.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error("Storage usage measurements must be non-negative safe integers");
  }
  return Math.ceil(dailyStoredBytes.reduce((sum, value) => sum + value, 0) / expectedDays);
}

export function calculateStorageChargePaise(
  dailyStoredBytes: number[],
  ratePerTiBMonthPaise: number,
): number {
  if (!Number.isSafeInteger(ratePerTiBMonthPaise) || ratePerTiBMonthPaise < 0) {
    throw new Error("Storage rate must be a non-negative integer amount in paise");
  }
  if (dailyStoredBytes.length === 0 || dailyStoredBytes.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error("Daily storage measurements are missing or invalid");
  }
  const byteDays = dailyStoredBytes.reduce((sum, value) => sum + value, 0);
  return Math.ceil((byteDays * ratePerTiBMonthPaise) / (STORAGE_TIB_BYTES * dailyStoredBytes.length));
}

export function calculateTransferChargePaise(transferBytes: number, ratePerGiBPaise: number): number {
  if (!Number.isSafeInteger(transferBytes) || transferBytes < 0 ||
      !Number.isSafeInteger(ratePerGiBPaise) || ratePerGiBPaise < 0) {
    throw new Error("Transfer usage or rate is invalid");
  }
  return Math.ceil((transferBytes * ratePerGiBPaise) / STORAGE_GIB_BYTES);
}

export function calculateInvoiceTotals(subtotalPaise: number, gstRateBps: number) {
  if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise < 0 ||
      !Number.isInteger(gstRateBps) || gstRateBps < 0 || gstRateBps > 10_000) {
    throw new Error("Invoice subtotal or GST rate is invalid");
  }
  const gstPaise = Math.ceil((subtotalPaise * gstRateBps) / 10_000);
  return { subtotalPaise, gstPaise, totalPaise: subtotalPaise + gstPaise };
}

export function canAutoCollectInvoice(input: {
  amountPaise: number;
  monthlySpendLimitPaise: number;
  mandateMaxAmountPaise: number | null;
  mandateConfirmed: boolean;
}): boolean {
  return Number.isSafeInteger(input.amountPaise) && input.amountPaise > 0 &&
    input.mandateConfirmed &&
    input.amountPaise <= input.monthlySpendLimitPaise &&
    input.mandateMaxAmountPaise !== null &&
    input.amountPaise <= input.mandateMaxAmountPaise &&
    input.amountPaise <= STORAGE_RECURRING_AFA_LIMIT_PAISE;
}

export function storageActivationAllowed(input: {
  quoteAccepted: boolean;
  depositBalancePaise: number;
  depositRequiredPaise: number;
  mandateConfirmed: boolean;
  providerProvisioningVerified: boolean;
}): boolean {
  return input.quoteAccepted &&
    input.depositBalancePaise >= input.depositRequiredPaise &&
    input.depositRequiredPaise > 0 &&
    input.mandateConfirmed &&
    input.providerProvisioningVerified;
}

export function refundableDepositAmount(input: {
  accountStatus: string;
  depositBalancePaise: number;
  unpaidInvoiceCount: number;
  contractualObligationsSettled: boolean;
}): number {
  if (input.accountStatus !== "CLOSED" || input.unpaidInvoiceCount !== 0 ||
      !input.contractualObligationsSettled) {
    throw new Error("Deposit refund requires account closure and settlement of all invoices and contractual obligations");
  }
  if (!Number.isSafeInteger(input.depositBalancePaise) || input.depositBalancePaise < 0) {
    throw new Error("Deposit balance is invalid");
  }
  return input.depositBalancePaise;
}

export function usageAlertLevel(usedBytes: number, allocatedBytes: number): 70 | 85 | 100 | null {
  if (!Number.isSafeInteger(usedBytes) || usedBytes < 0 ||
      !Number.isSafeInteger(allocatedBytes) || allocatedBytes <= 0) return null;
  const percent = (usedBytes / allocatedBytes) * 100;
  if (percent >= 100) return 100;
  if (percent >= 85) return 85;
  if (percent >= 70) return 70;
  return null;
}
