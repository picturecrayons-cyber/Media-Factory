import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";

export type SuperAdminInvestorOverview = {
  recordedCapitalPaise: string;
  investorAssignments: number;
  investorAccounts: number;
  activeInvestorAccounts: number;
  assignedTitles: number;
  commercialDeals: number;
  licensedDeals: number;
  negotiatingDeals: number;
  verifiedCapturedPaymentsPaise: string;
  buyerProspects: number;
  lastUpdatedAt: string;
};

/** Aggregate-only investor metrics. Private identities and assignment rows are never returned. */
export const getSuperAdminInvestorOverview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<SuperAdminInvestorOverview> => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");

    const sql = await getSql();
    const rows = await sql<{
      recorded_capital_paise: string | number | null;
      investor_assignments: number | string;
      investor_accounts: number | string;
      active_investor_accounts: number | string;
      assigned_titles: number | string;
      commercial_deals: number | string;
      licensed_deals: number | string;
      negotiating_deals: number | string;
      verified_captured_payments_paise: string | number | null;
      buyer_prospects: number | string;
      last_updated_at: string | Date | null;
    }>`
      select
        (select coalesce(sum(invested_amount_paise),0)::text from bridge_title_investors) as recorded_capital_paise,
        (select count(*)::int from bridge_title_investors) as investor_assignments,
        (select count(*)::int from bridge_profiles where account_type='investor') as investor_accounts,
        (select count(*)::int from bridge_profiles where account_type='investor' and email_verified=true) as active_investor_accounts,
        (select count(distinct title_id)::int from bridge_title_investors) as assigned_titles,
        (select count(*)::int from bridge_deals where upper(status) not in ('CANCELLED','REJECTED','REVOKED','EXPIRED')) as commercial_deals,
        (select count(*)::int from bridge_deals where upper(status) in ('LICENSED','APPROVED','COMPLETED','DELIVERED')) as licensed_deals,
        (select count(*)::int from bridge_deals where upper(status) in ('DRAFT','PROPOSED','NEGOTIATION','IN_NEGOTIATION','PENDING')) as negotiating_deals,
        (select coalesce(sum(amount_paise-coalesce(refunded_amount_paise,0)-coalesce(chargeback_amount_paise,0)),0)::text
           from bridge_payments where lower(status) in ('captured','paid','succeeded') and verified_at is not null) as verified_captured_payments_paise,
        (select count(*)::int from bridge_buyer_prospects where lower(prospect_status) not in ('archived','rejected')) as buyer_prospects,
        greatest(
          coalesce((select max(updated_at) from bridge_profiles where account_type='investor'), '-infinity'::timestamptz),
          coalesce((select max(created_at) from bridge_title_investors), '-infinity'::timestamptz),
          coalesce((select max(updated_at) from bridge_deals), '-infinity'::timestamptz),
          coalesce((select max(updated_at) from bridge_buyer_prospects), '-infinity'::timestamptz)
        ) as last_updated_at
    `;
    const row=rows[0];
    if(!row) throw new Error("Investor overview unavailable");
    const last=row.last_updated_at && String(row.last_updated_at)!=="-infinity"
      ? (row.last_updated_at instanceof Date ? row.last_updated_at.toISOString() : String(row.last_updated_at))
      : "";
    return {
      recordedCapitalPaise:String(row.recorded_capital_paise??"0"),
      investorAssignments:Number(row.investor_assignments??0),
      investorAccounts:Number(row.investor_accounts??0),
      activeInvestorAccounts:Number(row.active_investor_accounts??0),
      assignedTitles:Number(row.assigned_titles??0),
      commercialDeals:Number(row.commercial_deals??0),
      licensedDeals:Number(row.licensed_deals??0),
      negotiatingDeals:Number(row.negotiating_deals??0),
      verifiedCapturedPaymentsPaise:String(row.verified_captured_payments_paise??"0"),
      buyerProspects:Number(row.buyer_prospects??0),
      lastUpdatedAt:last
    };
  });
