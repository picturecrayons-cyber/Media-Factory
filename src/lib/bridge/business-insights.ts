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
 * Authenticated, tenant-scoped financial summary.
 * Only actual, verified receipts and paid settlement rows are reported as received/paid.
 * Estimates, signed deal values and pending allocations remain separate.
 */
export const getBusinessInsights = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.read_own");

    const sql = await getSql();
    const orgId = actor.accountType === "studio" ? actor.organizationId ?? null : null;
    // A Studio sees only titles owned by its verified organization or the signed-in member.
    // If organization membership is unavailable, scope falls back to the member's own titles.
    const titleWhere = orgId
      ? "(owner_user_id = $1 or owner_organization_id = $2)"
      : "owner_user_id = $1";
    const titleParams = orgId ? [actor.userId, orgId] : [actor.userId];

    // Counts and received licensing receipts are scoped to title ownership,
    // not display names or organization labels.
    const [titles, receipts, paidTitleSettlements, paidService, pendingService, pendingTitle, payout, receiptsByMonth, titleRevenue] = await Promise.all([
      sql.query<{ title_count: number; active_title_count: number }>(
        `select count(*)::int as title_count,
                count(*) filter (where status not in ('REVOKED','ARCHIVED'))::int as active_title_count
           from public.bridge_titles
          where ${titleWhere}`,
        titleParams,
      ),
      sql.query<AmountRow>(
        `select coalesce(sum(net_amount_paise),0) as amount_paise
           from public.bridge_licensing_receipts r
          where r.verification_status = 'VERIFIED'
            and r.title_id in (select id from public.bridge_titles where ${titleWhere})`,
        titleParams,
      ),
      sql.query<AmountRow>(
        `select coalesce(sum(s.revenue_received_paise),0) as amount_paise
           from public.bridge_title_settlements s
          where s.status = 'SETTLED'
            and s.title_id in (select id from public.bridge_titles where ${titleWhere})`,
        titleParams,
      ),
      sql.query<AmountRow>(
        `select coalesce(sum(l.amount_paise),0) as amount_paise
           from public.bridge_service_settlement_lines l
           join public.bridge_service_orders o on o.id = l.order_id
           join public.bridge_titles t on t.id = o.title_id
          where l.status = 'PAID'
            and l.beneficiary_user_id = $1
            and t.owner_user_id = $1`,
        titleParams,
      ),
      sql.query<AmountRow>(
        `select coalesce(sum(l.amount_paise),0) as amount_paise
           from public.bridge_service_settlement_lines l
           join public.bridge_service_orders o on o.id = l.order_id
           join public.bridge_titles t on t.id = o.title_id
          where l.status in ('PENDING','APPROVED','ON_HOLD')
            and l.beneficiary_user_id = $1
            and t.owner_user_id = $1`,
        [actor.userId],
      ),
      sql.query<AmountRow>(
        `select coalesce(sum(s.creator_payable_paise),0) as amount_paise
           from public.bridge_title_settlements s
          where s.status in ('PENDING','ON_HOLD')
            and s.title_id in (select id from public.bridge_titles where ${titleWhere})`,
        titleParams,
      ),
      sql.query<AmountRow>(
        `select coalesce(sum(p.amount_paise),0) as amount_paise
           from public.bridge_payout_requests p
          where p.requested_by = $1 and p.status = 'PAID'`,
        [actor.userId],
      ),
      sql.query<MonthRow>(
        `select to_char(date_trunc('month', r.recorded_at), 'YYYY-MM') as month,
                coalesce(sum(r.net_amount_paise),0) as amount_paise
           from public.bridge_licensing_receipts r
          where r.verification_status = 'VERIFIED'
            and r.title_id in (select id from public.bridge_titles where ${titleWhere})
            and r.recorded_at >= date_trunc('month', now()) - interval '11 months'
          group by 1 order by 1`,
        titleParams,
      ),
      sql.query<TitleRow>(
        `select r.title_id, t.name as title_name, coalesce(sum(r.net_amount_paise),0) as amount_paise
           from public.bridge_licensing_receipts r
           join public.bridge_titles t on t.id = r.title_id
          where r.verification_status = 'VERIFIED'
            and t.${titleWhere}
          group by r.title_id, t.name
          order by sum(r.net_amount_paise) desc
          limit 8`,
        titleParams,
      ),
    ]);

    const licensingReceived = amount(receipts[0]?.amount_paise);
    const titleSettlementReceived = amount(paidTitleSettlements[0]?.amount_paise);
    const servicePaid = amount(paidService[0]?.amount_paise);
    const pendingServiceAmount = amount(pendingService[0]?.amount_paise);
    const pendingTitleAmount = amount(pendingTitle[0]?.amount_paise);
    const payoutPaid = amount(payout[0]?.amount_paise);

    // These are independent accounting ledgers; do not combine them into one total.
    return {
      currency: "INR",
      scope: actor.accountType === "studio" ? (orgId ? "studio_organization_and_user" : "studio_user_only") : "creator_user",
      titleCount: Number(titles[0]?.title_count ?? 0),
      activeTitleCount: Number(titles[0]?.active_title_count ?? 0),
      licensing: {
        verifiedNetReceiptsPaise: licensingReceived,
        settledRevenuePaise: titleSettlementReceived,
        pendingCreatorPayablePaise: pendingTitleAmount,
        monthlyVerifiedNetReceipts: monthSeries(receiptsByMonth),
        byTitle: titleRevenue.map((row) => ({
          titleId: row.title_id,
          titleName: row.title_name,
          verifiedNetReceiptsPaise: amount(row.amount_paise),
        })),
      },
      serviceShare: {
        paidPaise: servicePaid,
        pendingPaise: pendingServiceAmount,
      },
      payouts: {
        paidPaise: payoutPaid,
      },
      dataQuality: {
        verifiedRevenueOnly: true,
        note: "Only VERIFIED licensing receipts and SETTLED title revenue are reported as received. Estimates and unverified records are excluded.",
      },
    };
  });
