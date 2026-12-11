import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { canReadInvestorAgreement } from "./rbac";

export type InvestorInvestment = {
  id: string;
  titleId: string;
  titleName: string;
  investmentReference: string | null;
  investedAmountPaise: number | string | null;
  participationPercent: number | string | null;
  createdAt: string;
};

/** Investor portfolio is always scoped to the authenticated, verified Bridge identity. */
export const listInvestorInvestments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ investments: InvestorInvestment[] }> => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "investor") {
      throw new Error("Investor account required");
    }
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      investor_user_id: string;
      investor_organization_id: string | null;
      investment_reference: string | null;
      invested_amount_paise: number | string | null;
      participation_percent: number | string | null;
      created_at: string | Date;
    }>`
      select i.id, i.title_id, t.name as title_name, i.investor_user_id,
             i.investor_organization_id, i.investment_reference,
             i.invested_amount_paise, i.participation_percent, i.created_at
      from bridge_title_investors i
      join bridge_titles t on t.id = i.title_id
      where (
        (i.investor_organization_id is not null and i.investor_organization_id = ${actor.organizationId ?? null}::uuid)
        or
        (i.investor_organization_id is null and i.investor_user_id = ${actor.userId})
      )
      order by i.created_at desc
      limit 200
    `;
    return { investments: rows.flatMap((row) => {
      if (!canReadInvestorAgreement(actor, {
        investorUserId: row.investor_user_id,
        investorOrganizationId: row.investor_organization_id,
      })) return [];
      return [{
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        investmentReference: row.investment_reference,
        investedAmountPaise: row.invested_amount_paise,
        participationPercent: row.participation_percent,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      }];
    }) };
  });


export type InvestorAgreementSummary = {
  id: string;
  titleId: string;
  agreementReference: string;
  returnModel: string;
  shareBps: number;
  capAmountPaise: number | string | null;
  currency: string;
  status: string;
  effectiveFrom: string;
  effectiveTo: string | null;
};

/** Lists only agreements explicitly assigned to this Investor user or active Investor organization. */
export const listInvestorAgreements = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ agreements: InvestorAgreementSummary[] }> => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "investor") {
      throw new Error("Investor account required");
    }

    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      investor_user_id: string;
      investor_organization_id: string | null;
      agreement_reference: string;
      return_model: string;
      share_bps: number;
      cap_amount_paise: number | string | null;
      currency: string;
      status: string;
      effective_from: string | Date;
      effective_to: string | Date | null;
    }>`
      select id, title_id, investor_user_id, investor_organization_id,
             agreement_reference, return_model, share_bps, cap_amount_paise,
             currency, status, effective_from, effective_to
      from bridge_investment_agreements
      where (
        (investor_organization_id is not null and investor_organization_id = ${actor.organizationId ?? null}::uuid)
        or
        (investor_organization_id is null and investor_user_id = ${actor.userId})
      )
      order by created_at desc
      limit 200
    `;

    const agreements = rows.flatMap((row) => {
      if (!canReadInvestorAgreement(actor, {
        investorUserId: row.investor_user_id,
        investorOrganizationId: row.investor_organization_id,
      })) return [];
      return [{
        id: row.id,
        titleId: row.title_id,
        agreementReference: row.agreement_reference,
        returnModel: row.return_model,
        shareBps: row.share_bps,
        capAmountPaise: row.cap_amount_paise,
        currency: row.currency,
        status: row.status,
        effectiveFrom: row.effective_from instanceof Date ? row.effective_from.toISOString() : String(row.effective_from),
        effectiveTo: row.effective_to instanceof Date ? row.effective_to.toISOString() : row.effective_to ? String(row.effective_to) : null,
      }];
    });

    return { agreements };
  });
