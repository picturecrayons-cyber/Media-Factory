import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";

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
      investment_reference: string | null;
      invested_amount_paise: number | string | null;
      participation_percent: number | string | null;
      created_at: string | Date;
    }>`
      select i.id, i.title_id, t.name as title_name, i.investment_reference,
             i.invested_amount_paise, i.participation_percent, i.created_at
      from bridge_title_investors i
      join bridge_titles t on t.id = i.title_id
      where i.investor_user_id = ${actor.userId}
      order by i.created_at desc
      limit 200
    `;
    return { investments: rows.map((row) => ({
      id: row.id,
      titleId: row.title_id,
      titleName: row.title_name,
      investmentReference: row.investment_reference,
      investedAmountPaise: row.invested_amount_paise,
      participationPercent: row.participation_percent,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    })) };
  });


const investorOpportunityInput = z.object({
  title: z.string().trim().min(3).max(180),
  summary: z.string().trim().min(10).max(5000),
  minimumInvestmentPaise: z.number().int().nonnegative().nullable().optional(),
  targetAmountPaise: z.number().int().nonnegative().nullable().optional(),
});
const investorApplicationInput = z.object({
  opportunityId: z.string().uuid(),
  interestNote: z.string().trim().min(10).max(2000),
});

async function requireInvestor(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole || actor.accountType !== "investor") throw new Error("Verified Investor account required");
  return actor;
}

export const listInvestorOpportunities = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireInvestor(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string; title: string; summary: string; minimum_investment_paise: number | string | null;
      target_amount_paise: number | string | null; created_at: string | Date;
    }>`select id, title, summary, minimum_investment_paise, target_amount_paise, created_at
      from bridge_investor_opportunities where status = 'OPEN'
      order by created_at desc limit 100`;
    return { investorUserId: actor.userId, opportunities: rows.map((row) => ({
      id: row.id, title: row.title, summary: row.summary,
      minimumInvestmentPaise: row.minimum_investment_paise,
      targetAmountPaise: row.target_amount_paise,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    })) };
  });

export const listInvestorApplications = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireInvestor(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string; opportunity_id: string; opportunity_title: string; interest_note: string;
      status: string; created_at: string | Date; updated_at: string | Date;
    }>`select a.id, a.opportunity_id, o.title as opportunity_title, a.interest_note,
        a.status, a.created_at, a.updated_at
      from bridge_investor_applications a
      join bridge_investor_opportunities o on o.id = a.opportunity_id
      where a.investor_user_id = ${actor.userId}
      order by a.created_at desc limit 100`;
    return { applications: rows.map((row) => ({
      id: row.id, opportunityId: row.opportunity_id, opportunityTitle: row.opportunity_title,
      interestNote: row.interest_note, status: row.status,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    })) };
  });

export const submitInvestorApplication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(investorApplicationInput)
  .handler(async ({ context, data }) => {
    const actor = await requireInvestor(context.userId);
    const sql = await getSql();
    return await sql.transaction(async (tx) => {
      const opportunities = await tx<{ id: string }>`select id from bridge_investor_opportunities
        where id = ${data.opportunityId}::uuid and status = 'OPEN' for share`;
      if (!opportunities[0]) throw new Error("This investment opportunity is not open");
      const inserted = await tx<{ id: string }>`insert into bridge_investor_applications
        (opportunity_id, investor_user_id, interest_note)
        values (${data.opportunityId}::uuid, ${actor.userId}, ${data.interestNote})
        on conflict (opportunity_id, investor_user_id) do nothing returning id`;
      if (!inserted[0]) throw new Error("You have already submitted interest for this opportunity");
      await tx`insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'investor.application_submitted', 'bridge_investor_application',
          ${inserted[0].id}, ${JSON.stringify({ opportunityId: data.opportunityId })})`;
      return { applicationId: inserted[0].id, status: "SUBMITTED" as const };
    });
  });

export const withdrawInvestorApplication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ applicationId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    const actor = await requireInvestor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string }>`select id, status
        from bridge_investor_applications
        where id = ${data.applicationId}::uuid and investor_user_id = ${actor.userId}
        for update`;
      if (!rows[0]) throw new Error("Investor application not found");
      if (!["SUBMITTED", "UNDER_REVIEW"].includes(rows[0].status)) {
        throw new Error("This application can no longer be withdrawn");
      }
      await tx`update bridge_investor_applications set status = 'WITHDRAWN', updated_at = now()
        where id = ${data.applicationId}::uuid and investor_user_id = ${actor.userId}`;
      await tx`insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'investor.application_withdrawn', 'bridge_investor_application',
          ${data.applicationId}, ${JSON.stringify({ previousStatus: rows[0].status })})`;
      return { applicationId: data.applicationId, status: "WITHDRAWN" as const };
    });
  });

export const createInvestorOpportunity = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(investorOpportunityInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin platform authorization required");
    const sql = await getSql();
    return await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string }>`insert into bridge_investor_opportunities
        (title, summary, minimum_investment_paise, target_amount_paise, status, created_by)
        values (${data.title}, ${data.summary}, ${data.minimumInvestmentPaise ?? null},
          ${data.targetAmountPaise ?? null}, 'OPEN', ${actor.userId}) returning id`;
      await tx`insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'investor.opportunity_opened', 'bridge_investor_opportunity',
          ${rows[0].id}, ${JSON.stringify({ title: data.title })})`;
      return { opportunityId: rows[0].id, status: "OPEN" as const };
    });
  });


const adminApplicationStatusInput = z.object({
  applicationId: z.string().uuid(),
  status: z.enum(["UNDER_REVIEW", "APPROVED", "DECLINED", "WITHDRAWN"]),
});

export const listAdminInvestorApplications = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin authorization required");
    const sql = await getSql();
    const rows = await sql<{
      id: string; opportunity_id: string; opportunity_title: string; investor_user_id: string;
      investor_name: string; investor_email: string; interest_note: string; status: string; created_at: string | Date;
    }>`select a.id, a.opportunity_id, o.title as opportunity_title, a.investor_user_id,
        p.display_name as investor_name, p.email as investor_email, a.interest_note, a.status, a.created_at
      from bridge_investor_applications a
      join bridge_investor_opportunities o on o.id = a.opportunity_id
      join bridge_profiles p on p.user_id = a.investor_user_id
      order by a.created_at desc limit 500`;
    return { applications: rows.map((row) => ({
      id: row.id, opportunityId: row.opportunity_id, opportunityTitle: row.opportunity_title,
      investorUserId: row.investor_user_id, investorName: row.investor_name, investorEmail: row.investor_email,
      interestNote: row.interest_note, status: row.status,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    })) };
  });

export const updateInvestorApplicationStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(adminApplicationStatusInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin authorization required");
    const sql = await getSql();
    return await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string }>`select id, status from bridge_investor_applications
        where id = ${data.applicationId}::uuid for update`;
      if (!rows[0]) throw new Error("Investor application not found");
      await tx`update bridge_investor_applications set status = ${data.status}, updated_at = now()
        where id = ${data.applicationId}::uuid`;
      await tx`insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'investor.application_status_updated', 'bridge_investor_application',
          ${data.applicationId}, ${JSON.stringify({ previousStatus: rows[0].status, status: data.status })})`;
      return { applicationId: data.applicationId, status: data.status };
    });
  });
