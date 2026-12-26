import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { bridgeEnv } from "./env";

type InternalPayment = {
  id: string;
  purpose: string;
  provider: string;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  amount_paise: number;
  currency: string;
  status: string;
  provider_fee_paise: number | null;
  provider_tax_paise: number | null;
  refunded_amount_paise: number | null;
  chargeback_amount_paise: number | null;
  verified_at: string | null;
  created_at: string;
};

type RazorpayPayment = {
  id: string;
  order_id: string | null;
  status: string;
  amount: number;
  currency: string;
  amount_refunded?: number;
  created_at?: number;
};

type RazorpayPaymentList = { items?: RazorpayPayment[] };

function maskReference(value: string | null | undefined) {
  if (!value) return null;
  return value.length <= 6 ? "••••••" : "••••••" + value.slice(-6);
}

function formatProviderDate(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value)
    ? new Date(value * 1000).toISOString()
    : null;
}

/**
 * Read-only Super Admin reconciliation. It only reads Bridge payment records
 * and Razorpay's payment-list API. It never creates, captures, refunds, edits,
 * settles, or grants an entitlement.
 */
export const getAdminPaymentReconciliation = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.read");
    if (actor.internalRole !== "super_admin") {
      throw new Error("Super Admin access required");
    }

    const sql = await getSql();
    const internalRows = await sql<InternalPayment>`
      select id, purpose, provider, provider_order_id, provider_payment_id,
        amount_paise, currency, status, provider_fee_paise, provider_tax_paise,
        refunded_amount_paise, chargeback_amount_paise, verified_at, created_at
      from public.bridge_payments
      order by created_at desc
      limit 250
    `;

    const keyId = bridgeEnv.razorpayKeyId();
    const keySecret = bridgeEnv.razorpayKeySecret();
    let providerStatus: "CONNECTED" | "NOT_CONFIGURED" | "ERROR" = "NOT_CONFIGURED";
    let providerPayments: RazorpayPayment[] = [];
    let providerCheckedAt: string | null = null;

    if (keyId && keySecret) {
      try {
        const authorization = Buffer.from(keyId + ":" + keySecret).toString("base64");
        const response = await fetch("https://api.razorpay.com/v1/payments?count=100", {
          method: "GET",
          headers: { Authorization: "Basic " + authorization, Accept: "application/json" },
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Provider read failed");
        const payload = (await response.json()) as RazorpayPaymentList;
        providerPayments = Array.isArray(payload.items) ? payload.items : [];
        providerStatus = "CONNECTED";
        providerCheckedAt = new Date().toISOString();
      } catch {
        providerStatus = "ERROR";
      }
    }

    const reconciled = providerPayments.map((payment) => {
      const paymentIdMatches = internalRows.filter((row) => row.provider_payment_id === payment.id);
      const orderMatches = internalRows.filter((row) => row.provider_order_id && payment.order_id && row.provider_order_id === payment.order_id);
      const referenceConflicts = orderMatches.filter((row) => row.provider_payment_id && row.provider_payment_id !== payment.id);
      const matches = paymentIdMatches.length ? paymentIdMatches : orderMatches.filter((row) => !row.provider_payment_id);
      if (matches.length !== 1) {
        return {
          reference: maskReference(payment.id),
          orderReference: maskReference(payment.order_id),
          amountPaise: payment.amount,
          currency: payment.currency,
          providerStatus: payment.status,
          providerCreatedAt: formatProviderDate(payment.created_at),
          reconciliation: referenceConflicts.length ? "REFERENCE_CONFLICT" : matches.length > 1 ? "AMBIGUOUS_MATCH" : "UNMATCHED_PROVIDER_PAYMENT",
          purpose: null,
          internalStatus: null,
          refundAmountPaise: payment.amount_refunded ?? null,
        };
      }

      const row = matches[0];
      const amountMatches = Number(row.amount_paise) === Number(payment.amount);
      const currencyMatches = row.currency === payment.currency;
      const reconciliation = !amountMatches || !currencyMatches
        ? "AMOUNT_OR_CURRENCY_MISMATCH"
        : payment.status === "captured"
          ? "MATCHED_CAPTURED"
          : "MATCHED_NOT_CAPTURED";
      return {
        reference: maskReference(payment.id),
        orderReference: maskReference(payment.order_id),
        amountPaise: payment.amount,
        currency: payment.currency,
        providerStatus: payment.status,
        providerCreatedAt: formatProviderDate(payment.created_at),
        reconciliation,
        purpose: row.purpose,
        internalStatus: row.status,
        refundAmountPaise: payment.amount_refunded ?? null,
      };
    });

    const internal = internalRows.map((row) => {
      const providerMatch = providerPayments.find((payment) =>
        (row.provider_payment_id && row.provider_payment_id === payment.id) ||
        (!row.provider_payment_id && row.provider_order_id && payment.order_id && row.provider_order_id === payment.order_id)
      );
      return {
        reference: maskReference(row.provider_payment_id),
        orderReference: maskReference(row.provider_order_id),
        amountPaise: Number(row.amount_paise),
        currency: row.currency,
        purpose: row.purpose,
        internalStatus: row.status,
        provider: row.provider,
        providerStatus: providerMatch?.status ?? null,
        reconciliation: providerStatus !== "CONNECTED"
          ? "PROVIDER_NOT_CHECKED"
          : providerMatch
            ? (Number(row.amount_paise) === Number(providerMatch.amount) && row.currency === providerMatch.currency
                ? "MATCHED"
                : "AMOUNT_OR_CURRENCY_MISMATCH")
            : "NOT_FOUND_IN_RECENT_PROVIDER_PAGE",
        feePaise: row.provider_fee_paise == null ? null : Number(row.provider_fee_paise),
        taxPaise: row.provider_tax_paise == null ? null : Number(row.provider_tax_paise),
        refundedPaise: row.refunded_amount_paise == null ? null : Number(row.refunded_amount_paise),
        chargebackPaise: row.chargeback_amount_paise == null ? null : Number(row.chargeback_amount_paise),
        verifiedAt: row.verified_at,
        createdAt: row.created_at,
      };
    });

    const captured = reconciled.filter((item) => item.providerStatus === "captured");
    const unmatchedProvider = reconciled.filter((item) =>
      item.reconciliation === "UNMATCHED_PROVIDER_PAYMENT" ||
      item.reconciliation === "AMBIGUOUS_MATCH" ||
      item.reconciliation === "REFERENCE_CONFLICT"
    );
    const mismatches = reconciled.filter((item) => item.reconciliation === "AMOUNT_OR_CURRENCY_MISMATCH");

    return {
      checkedAt: new Date().toISOString(),
      providerCheckedAt,
      providerStatus,
      providerPageSize: providerPayments.length,
      providerPageLimit: 100,
      internalRecordLimit: 250,
      internalRecordCount: internal.length,
      providerPaymentCount: reconciled.length,
      capturedCount: captured.length,
      capturedGrossPaise: captured.reduce((sum, item) => sum + (item.providerStatus === "captured" ? item.amountPaise : 0), 0),
      unmatchedProviderCount: unmatchedProvider.length,
      mismatchCount: mismatches.length,
      reconciled,
      internal,
    };
  });
