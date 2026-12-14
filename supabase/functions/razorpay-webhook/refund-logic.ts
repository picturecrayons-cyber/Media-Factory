export type RazorpayRefundItem = {
  id?: unknown;
  status?: unknown;
  amount?: unknown;
};

export type RefundReconciliation = {
  valid: boolean;
  processedTotal: number;
  fullyRefunded: boolean;
  reason?: string;
};

/**
 * Deduplicate provider refund rows by refund ID before summing. A rental is
 * revoked only when the provider's processed refunds cover the full payment.
 */
export function reconcileProcessedRefunds(
  items: RazorpayRefundItem[],
  currentRefundId: string,
  currentRefundAmount: number,
  originalAmount: number,
): RefundReconciliation {
  if (!Number.isSafeInteger(originalAmount) || originalAmount <= 0) {
    return { valid: false, processedTotal: 0, fullyRefunded: false, reason: "invalid_original_amount" };
  }

  const byId = new Map<string, number>();
  for (const item of items) {
    if (String(item.status ?? "").toLowerCase() !== "processed") continue;
    if (typeof item.id !== "string" || !item.id.startsWith("rfnd_")) {
      return { valid: false, processedTotal: 0, fullyRefunded: false, reason: "invalid_refund_id" };
    }
    const amount = Number(item.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return { valid: false, processedTotal: 0, fullyRefunded: false, reason: "invalid_refund_amount" };
    }
    const previous = byId.get(item.id);
    if (previous !== undefined && previous !== amount) {
      return { valid: false, processedTotal: 0, fullyRefunded: false, reason: "refund_id_amount_conflict" };
    }
    byId.set(item.id, amount);
  }

  if (!byId.has(currentRefundId)) {
    return { valid: false, processedTotal: 0, fullyRefunded: false, reason: "current_refund_not_confirmed" };
  }
  if (!Number.isSafeInteger(currentRefundAmount) || currentRefundAmount <= 0 || byId.get(currentRefundId) !== currentRefundAmount) {
    return { valid: false, processedTotal: 0, fullyRefunded: false, reason: "current_refund_amount_mismatch" };
  }

  const processedTotal = [...byId.values()].reduce((sum, amount) => sum + amount, 0);
  if (!Number.isSafeInteger(processedTotal) || processedTotal > originalAmount) {
    return { valid: false, processedTotal, fullyRefunded: false, reason: "refund_total_exceeds_payment" };
  }

  return {
    valid: true,
    processedTotal,
    fullyRefunded: processedTotal === originalAmount,
  };
}
