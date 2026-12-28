export const STORAGE_TIB_BYTES = 1024 ** 4;
export const STORAGE_GIB_BYTES = 1024 ** 3;
export const STORAGE_RECURRING_AFA_LIMIT_PAISE = 1_500_000; // ₹15,000; higher debits require additional customer authentication unless separately confirmed eligible.

export type DepositLedgerEntry = {
  entryType: "DEPOSIT_RECEIVED" | "DEPOSIT_REFUND" | "DEPOSIT_ADJUSTMENT" | "DEPOSIT_HOLD" | "DEPOSIT_RELEASE";
  amountPaise: number;
};

function safeNumber(value: bigint, label: string): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${label} exceeds the supported safe integer range`);
  }
  return Number(value);
}

function ceilDivide(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error("Billing denominator must be positive");
  return (numerator + denominator - 1n) / denominator;
}

export function calculateDepositBalance(entries: DepositLedgerEntry[]): number {
  const balance = entries.reduce((current, entry) => {
    if (!Number.isSafeInteger(entry.amountPaise) || entry.amountPaise <= 0) {
      throw new Error("Deposit ledger contains an invalid amount");
    }
    switch (entry.entryType) {
      case "DEPOSIT_RECEIVED":
      case "DEPOSIT_RELEASE":
      case "DEPOSIT_ADJUSTMENT":
        return current + BigInt(entry.amountPaise);
      case "DEPOSIT_REFUND":
      case "DEPOSIT_HOLD":
        return current - BigInt(entry.amountPaise);
    }
  }, 0n);
  if (balance < 0n) throw new Error("Deposit ledger balance cannot be negative");
  return safeNumber(balance, "Deposit balance");
}

export function calculateAverageStoredBytes(dailyStoredBytes: number[], expectedDays: number): number {
  if (!Number.isInteger(expectedDays) || expectedDays < 1 || dailyStoredBytes.length !== expectedDays) {
    throw new Error("A complete set of daily storage measurements is required before invoicing");
  }
  if (dailyStoredBytes.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error("Storage usage measurements must be non-negative safe integers");
  }
  const total = dailyStoredBytes.reduce((sum, value) => sum + BigInt(value), 0n);
  return safeNumber(ceilDivide(total, BigInt(expectedDays)), "Average stored bytes");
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
  const byteDays = dailyStoredBytes.reduce((sum, value) => sum + BigInt(value), 0n);
  const charge = ceilDivide(
    byteDays * BigInt(ratePerTiBMonthPaise),
    BigInt(STORAGE_TIB_BYTES) * BigInt(dailyStoredBytes.length),
  );
  return safeNumber(charge, "Storage charge");
}

export function calculateTransferChargePaise(transferBytes: number, ratePerGiBPaise: number): number {
  if (!Number.isSafeInteger(transferBytes) || transferBytes < 0 ||
      !Number.isSafeInteger(ratePerGiBPaise) || ratePerGiBPaise < 0) {
    throw new Error("Transfer usage or rate is invalid");
  }
  return safeNumber(
    ceilDivide(BigInt(transferBytes) * BigInt(ratePerGiBPaise), BigInt(STORAGE_GIB_BYTES)),
    "Transfer charge",
  );
}

export function calculateInvoiceTotals(subtotalPaise: number, gstRateBps: number) {
  if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise < 0 ||
      !Number.isInteger(gstRateBps) || gstRateBps < 0 || gstRateBps > 10_000) {
    throw new Error("Invoice subtotal or GST rate is invalid");
  }
  const gstPaise = safeNumber(
    ceilDivide(BigInt(subtotalPaise) * BigInt(gstRateBps), 10_000n),
    "GST amount",
  );
  return { subtotalPaise, gstPaise, totalPaise: safeNumber(BigInt(subtotalPaise) + BigInt(gstPaise), "Invoice total") };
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
