import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { assertPermission } from "@/lib/bridge/rbac";

/**
 * Read-only, organization-wide revenue snapshot for the verified Super Admin.
 * Amounts are reported only when the captured event contains a numeric INR amount.
 * Refunds, fees, taxes, subscriptions and external payouts are deliberately not
 * inferred from this event summary.
 */
export const getBusinessRevenueOverview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({}))
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Forbidden");
    assertPermission(actor, "finance.read");

    const sql = await getSql();
    const [row] = await sql<{
      receipt_count: number | string;
      known_inr_count: number | string;
      missing_amount_count: number | string;
      non_inr_count: number | string;
      known_inr_amount_paise: string | null;
    }>`
      with canonical_receipts as (
        select distinct on (e.razorpay_payment_id)
          e.razorpay_payment_id,
          coalesce(
            e.payload->>'amount',
            e.payload#>>'{payment,amount}',
            e.payload#>>'{payload,payment,entity,amount}'
          ) as amount_text,
          coalesce(
            e.payload->>'currency',
            e.payload#>>'{payment,currency}',
            e.payload#>>'{payload,payment,entity,currency}'
          ) as currency
        from loop_payment_events e
        where e.status in ('captured','processed')
          and e.razorpay_payment_id is not null
        order by e.razorpay_payment_id, e.received_at desc
      )
      select
        count(*)::int as receipt_count,
        count(*) filter (
          where currency = 'INR' and amount_text ~ '^[0-9]+$'
        )::int as known_inr_count,
        count(*) filter (
          where amount_text is null or amount_text !~ '^[0-9]+$'
        )::int as missing_amount_count,
        count(*) filter (
          where currency is distinct from 'INR'
        )::int as non_inr_count,
        coalesce(sum(
          case
            when currency = 'INR' and amount_text ~ '^[0-9]+$'
            then amount_text::numeric
            else 0
          end
        ), 0)::text as known_inr_amount_paise
      from canonical_receipts
    `;

    return {
      capturedReceiptCount: Number(row?.receipt_count ?? 0),
      knownInrReceiptCount: Number(row?.known_inr_count ?? 0),
      missingAmountCount: Number(row?.missing_amount_count ?? 0),
      nonInrReceiptCount: Number(row?.non_inr_count ?? 0),
      knownInrAmountPaise: row?.known_inr_amount_paise ?? "0",
      reconciliationStatus: "NOT_RECONCILED" as const,
      subscriptionRevenueStatus: "NOT_VERIFIED" as const,
      externalPayoutStatus: "NOT_VERIFIED" as const,
    };
  });
