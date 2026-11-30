import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { canAccessDashboard } from "./rbac";

export type InvestorCentreRecord = {
  id: string;
  titleId: string;
  titleName: string;
  investorName: string;
  investorUserId: string | null;
  linkedProfileName: string | null;
  investmentReference: string | null;
  investedAmountPaise: number | string | null;
  currency: string;
  participationPercent: number | string | null;
  createdAt: string;
};

export type InvestorTitleSettlement = {
  titleId: string;
  titleName: string;
  settlementCount: number;
  investorPayablePaise: number | string;
  settledInvestorPayablePaise: number | string;
  pendingCount: number;
};

export const listInvestorCentre = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{
    records: InvestorCentreRecord[];
    titleSettlements: InvestorTitleSettlement[];
  }> => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessDashboard(actor)) throw new Error("Super Admin access required");

    const sql = await getSql();
    const records = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      investor_name: string;
      investor_user_id: string | null;
      linked_profile_name: string | null;
      investment_reference: string | null;
      invested_amount_paise: number | string | null;
      currency: string;
      participation_percent: number | string | null;
      created_at: string | Date;
    }>`
      select i.id, i.title_id, t.name as title_name, i.investor_name,
             i.investor_user_id, p.display_name as linked_profile_name,
             i.investment_reference, i.invested_amount_paise, i.currency,
             i.participation_percent, i.created_at
      from public.bridge_title_investors i
      join public.bridge_titles t on t.id = i.title_id
      left join public.bridge_profiles p on p.user_id = i.investor_user_id
      order by i.created_at desc
      limit 500
    `;

    const settlements = await sql<{
      title_id: string;
      title_name: string;
      settlement_count: number;
      investor_payable_paise: number | string;
      settled_investor_payable_paise: number | string;
      pending_count: number;
    }>`
      select s.title_id, t.name as title_name,
             count(*)::int as settlement_count,
             coalesce(sum(s.investor_payable_paise), 0)::bigint as investor_payable_paise,
             coalesce(sum(case when s.status = 'SETTLED' then s.investor_payable_paise else 0 end), 0)::bigint as settled_investor_payable_paise,
             count(*) filter (where s.status in ('PENDING','PARTIAL','ON_HOLD'))::int as pending_count
      from public.bridge_title_settlements s
      join public.bridge_titles t on t.id = s.title_id
      group by s.title_id, t.name
      order by t.name
      limit 500
    `;

    return {
      records: records.map((row) => ({
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        investorName: row.investor_name,
        investorUserId: row.investor_user_id,
        linkedProfileName: row.linked_profile_name,
        investmentReference: row.investment_reference,
        investedAmountPaise: row.invested_amount_paise,
        currency: row.currency,
        participationPercent: row.participation_percent,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      })),
      titleSettlements: settlements.map((row) => ({
        titleId: row.title_id,
        titleName: row.title_name,
        settlementCount: Number(row.settlement_count),
        investorPayablePaise: row.investor_payable_paise,
        settledInvestorPayablePaise: row.settled_investor_payable_paise,
        pendingCount: Number(row.pending_count),
      })),
    };
  });
