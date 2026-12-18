import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

type AmountRow = { amount_paise: number | string | null };
type MonthRow = { month: string; amount_paise: number | string };
type TitleRow = { title_id: string; title_name: string; amount_paise: number | string };

function amount(value: number | string | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function monthSeries(rows: MonthRow[]) {
  return rows.map((row) => ({
    month: row.month,
    amountPaise: amount(row.amount_paise),
  }));
}

/**
 * Read-only, tenant-scoped finance view for a verified Creator or Studio.
 * Only verified receipts are included in the revenue chart. Contract values,
 * quote estimates and unverified statements are intentionally excluded.
 */
export const getBusinessInsights = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.read_own");

    const sql = await getSql();
    const organizationId =
      actor.accountType === "studio" ? actor.organizationId ?? null : null;
    // Never infer organization access from its display name. Membership is resolved
    // by the authenticated Bridge session; absent membership falls back to own titles.
    const titlePredicate = organizationId
      ? "(t.owner_user_id = $1 or t.owner_organization_id = $2)"
      : "t.owner_user_id = $1";
    const titleParams = organizationId
      ? [actor.userId, organizationId]
      : [actor.userId];

    const [titleCounts, verifiedReceipts, settledTitleRevenue, pendingCreatorPayables, monthRows, byTitleRows, paidServiceShare, pendingServiceShare, paidPayouts] =
      await Promise.all([
        sql.query<{ title_count: number; active_title_count: number }>(
          `select count(*)::int as title_count,
                  count(*) filter (where t.status not in ('REVOKED','ARCHIVED'))::int as active_title_count
             from public.bridge_titles t
            where ${titlePredicate}`,
          titleParams,
        ),
        sql.query<AmountRow>(
          `select coalesce(sum(r.net_amount_paise),0) as amount_paise
             from public.bridge_licensing_receipts r
             join public.bridge_titles t on t.id = r.title_id
            where r.verification_status = 'VERIFIED'
              and ${titlePredicate}`,
          titleParams,
        ),
        sql.query<AmountRow>(
          `select coalesce(sum(s.revenue_received_paise),0) as amount_paise
             from public.bridge_title_settlements s
             join public.bridge_titles t on t.id = s.title_id
            where s.status = 'SETTLED'
              and ${titlePredicate}`,
          titleParams,
        ),
        sql.query<AmountRow>(
          `select coalesce(sum(s.creator_payable_paise),0) as amount_paise
             from public.bridge_title_settlements s
             join public.bridge_titles t on t.id = s.title_id
            where s.status in ('PENDING','ON_HOLD')
              and ${titlePredicate}`,
          titleParams,
        ),
        sql.query<MonthRow>(
          `select to_char(date_trunc('month', r.recorded_at), 'YYYY-MM') as month,
                  coalesce(sum(r.net_amount_paise),0) as amount_paise
             from public.bridge_licensing_receipts r
             join public.bridge_titles t on t.id = r.title_id
            where r.verification_status = 'VERIFIED'
              and r.recorded_at >= date_trunc('month', now()) - interval '11 months'
              and ${titlePredicate}
            group by 1 order by 1`,
          titleParams,
        ),
        sql.query<TitleRow>(
          `select r.title_id, t.name as title_name,
                  coalesce(sum(r.net_amount_paise),0) as amount_paise
             from public.bridge_licensing_receipts r
             join public.bridge_titles t on t.id = r.title_id
            where r.verification_status = 'VERIFIED'
              and ${titlePredicate}
            group by r.title_id, t.name
            order by sum(r.net_amount_paise) desc
            limit 8`,
          titleParams,
        ),
        sql.query<AmountRow>(
          `select coalesce(sum(l.amount_paise),0) as amount_paise
             from public.bridge_service_settlement_lines l
             join public.bridge_service_orders o on o.id = l.order_id
            where l.status = 'PAID'
              and l.beneficiary_user_id = $1
              and o.user_id = $1`,
          [actor.userId],
        ),
        sql.query<AmountRow>(
          `select coalesce(sum(l.amount_paise),0) as amount_paise
             from public.bridge_service_settlement_lines l
             join public.bridge_service_orders o on o.id = l.order_id
            where l.status in ('PENDING','APPROVED','ON_HOLD')
              and l.beneficiary_user_id = $1
              and o.user_id = $1`,
          [actor.userId],
        ),
        sql.query<AmountRow>(
          `select coalesce(sum(p.amount_paise),0) as amount_paise
             from public.bridge_payout_requests p
             join public.bridge_payout_beneficiaries b on b.id = p.beneficiary_id
            where b.beneficiary_user_id = $1
              and p.status = 'PAID'`,
          [actor.userId],
        ),
      ]);

    return {
      currency: "INR",
      scope: actor.accountType === "studio"
        ? (organizationId ? "studio_organization_and_user" : "studio_user_only")
        : "creator_user",
      titleCount: Number(titleCounts[0]?.title_count ?? 0),
      activeTitleCount: Number(titleCounts[0]?.active_title_count ?? 0),
      licensing: {
        verifiedNetReceiptsPaise: amount(verifiedReceipts[0]?.amount_paise),
        settledRevenuePaise: amount(settledTitleRevenue[0]?.amount_paise),
        pendingCreatorPayablePaise: amount(pendingCreatorPayables[0]?.amount_paise),
        monthlyVerifiedNetReceipts: monthSeries(monthRows),
        byTitle: byTitleRows.map((row) => ({
          titleId: row.title_id,
          titleName: row.title_name,
          verifiedNetReceiptsPaise: amount(row.amount_paise),
        })),
      },
      serviceShare: {
        paidPaise: amount(paidServiceShare[0]?.amount_paise),
        pendingPaise: amount(pendingServiceShare[0]?.amount_paise),
      },
      payouts: {
        paidPaise: amount(paidPayouts[0]?.amount_paise),
      },
      dataQuality: {
        verifiedRevenueOnly: true,
        note: "Only VERIFIED licensing receipts and SETTLED title revenue are reported as received. Estimates, contracts and unverified statements are excluded.",
      },
    };
  });
