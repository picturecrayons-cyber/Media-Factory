import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { canReadTitle, assertPermission } from "./rbac";
import { writeAudit } from "./audit";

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


const investorAssignmentSchema = z.object({
  titleId: z.string().min(8).max(128),
  investorName: z.string().trim().min(2).max(160),
  investorUserId: z.string().min(8).max(128).nullable().optional(),
  investmentReference: z.string().trim().max(160).nullable().optional(),
  investedAmountPaise: z.number().int().min(0).max(100_000_000_000),
  currency: z.enum(["INR", "USD", "AED", "GBP", "EUR"]).default("INR"),
  participationPercent: z.number().min(0).max(100),
  notes: z.string().trim().max(2000).nullable().optional(),
});

/** Persist the investor register entry atomically; caller must authorize the actor first. */
export async function persistInvestorInvestment(
  sql: Sql,
  actorUserId: string,
  data: z.infer<typeof investorAssignmentSchema>,
) {
  const id = crypto.randomUUID();
  await sql.transaction(async (tx) => {
    // Lock and validate the investor identity in the same transaction as the assignment.
    // This prevents a profile being downgraded or unverified between validation and insert.
    if (data.investorUserId) {
      const profiles = await tx<{ user_id: string }>`
        select user_id from bridge_profiles
        where user_id = ${data.investorUserId}
          and account_type = 'investor' and internal_role is null and email_verified = true
        for share
      `;
      if (!profiles[0]) throw new Error("Select a verified Investor account. Buyer accounts cannot be assigned as investors.");
    }
    const locked = await tx<{ id: string }>`select id from bridge_titles where id = ${data.titleId} for update`;
    if (!locked[0]) throw new Error("Title not found");
    const totals = await tx<{ participation: number | string }>`
      select coalesce(sum(participation_percent), 0) as participation
      from bridge_title_investors where title_id = ${data.titleId}
    `;
    const current = Number(totals[0]?.participation ?? 0);
    if (current + data.participationPercent > 100.0000) {
      throw new Error("Total recorded investor participation cannot exceed 100%.");
    }
    await tx`
      insert into bridge_title_investors (
        id, title_id, investor_name, investor_user_id, investment_reference,
        invested_amount_paise, currency, participation_percent, notes, created_by
      ) values (
        ${id}, ${data.titleId}, ${data.investorName}, ${data.investorUserId ?? null},
        ${data.investmentReference ?? null}, ${data.investedAmountPaise},
        ${data.currency}, ${data.participationPercent}, ${data.notes ?? null}, ${actorUserId}
      )
    `;
    await writeAudit({
      actorUserId,
      action: "finance.investor_assignment_created",
      entityType: "bridge_title_investor",
      entityId: id,
      metadata: {
        titleId: data.titleId, investorUserId: data.investorUserId ?? null,
        investedAmountPaise: data.investedAmountPaise, currency: data.currency,
        participationPercent: data.participationPercent,
      },
    }, tx);
  });
  return { investmentId: id, titleId: data.titleId, entitlementGranted: false, ownershipChanged: false };
}

/** Internal investor register. finance.configure is restricted to Super Admin. */
export const listAdminInvestorInvestments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; investor_name: string;
      investor_user_id: string | null; investor_email: string | null; investment_reference: string | null;
      invested_amount_paise: number | string | null; currency: string;
      participation_percent: number | string | null; notes: string | null; created_at: string | Date;
    }>`
      select i.id, i.title_id, t.name as title_name, i.investor_name,
             i.investor_user_id, p.email as investor_email, i.investment_reference,
             i.invested_amount_paise, i.currency, i.participation_percent, i.notes, i.created_at
      from bridge_title_investors i
      join bridge_titles t on t.id = i.title_id
      left join bridge_profiles p on p.user_id = i.investor_user_id
      order by i.created_at desc
      limit 300
    `;
    return { investments: rows.map((row) => ({
      id: row.id, titleId: row.title_id, titleName: row.title_name, investorName: row.investor_name,
      investorUserId: row.investor_user_id, investorEmail: row.investor_email,
      investmentReference: row.investment_reference, investedAmountPaise: row.invested_amount_paise,
      currency: row.currency, participationPercent: row.participation_percent, notes: row.notes,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    })) };
  });

export const listVerifiedInvestorAccounts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");
    const sql = await getSql();
    const rows = await sql<{ user_id: string; display_name: string; email: string }>`
      select user_id, display_name, email
      from bridge_profiles
      where account_type = 'investor' and internal_role is null and email_verified = true
      order by display_name
      limit 200
    `;
    return { investors: rows };
  });

export const createInvestorInvestment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(investorAssignmentSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Title not found or not accessible");
    const sql = await getSql();
    return persistInvestorInvestment(sql, actor.userId, data);
  });
