import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import {
  canInvestorReadDeal,
  canTransitionInvestorDeal,
  type InvestorDealStage,
} from "./investor-deal-workflow";

function assertSuperAdmin(actor: { internalRole: string | null; emailVerified: boolean }) {
  if (!actor.emailVerified || actor.internalRole !== "super_admin") {
    throw new Error("Verified Super Admin required");
  }
}

const STAGES = [
  "INTEREST_RECEIVED", "DUE_DILIGENCE", "PROPOSAL_SUBMITTED",
  "TERM_SHEET_ISSUED", "AGREEMENT_PENDING", "AGREEMENT_EXECUTED",
  "FUNDING_PENDING", "FUNDED", "DECLINED", "WITHDRAWN",
] as const;

export type InvestorDealView = {
  id: string;
  titleId: string;
  titleName: string;
  stage: InvestorDealStage;
  proposalAmountPaise: number | null;
  verifiedFundingAmountPaise: number | null;
  participationPercent: number | null;
  investmentReference: string | null;
  termSheetDocumentId: string | null;
  executedAgreementDocumentId: string | null;
  fundingEvidenceReference: string | null;
  createdAt: string;
  updatedAt: string;
};

function mapDeal(row: {
  id: string; title_id: string; title_name: string; stage: InvestorDealStage;
  proposal_amount_paise: number | string | null; verified_funding_amount_paise: number | string | null;
  participation_percent: number | string | null; investment_reference: string | null;
  term_sheet_document_id: string | null; executed_agreement_document_id: string | null;
  funding_evidence_reference: string | null; created_at: string | Date; updated_at: string | Date;
}): InvestorDealView {
  const iso = (value: string | Date) => value instanceof Date ? value.toISOString() : String(value);
  return {
    id: row.id, titleId: row.title_id, titleName: row.title_name, stage: row.stage,
    proposalAmountPaise: row.proposal_amount_paise == null ? null : Number(row.proposal_amount_paise),
    verifiedFundingAmountPaise: row.verified_funding_amount_paise == null ? null : Number(row.verified_funding_amount_paise),
    participationPercent: row.participation_percent == null ? null : Number(row.participation_percent),
    investmentReference: row.investment_reference,
    termSheetDocumentId: row.term_sheet_document_id,
    executedAgreementDocumentId: row.executed_agreement_document_id,
    fundingEvidenceReference: row.funding_evidence_reference,
    createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
  };
}

/** Investor sees only their own Bridge-mediated deal pipeline. */
export const listMyInvestorDeals = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ deals: InvestorDealView[] }> => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canInvestorReadDeal({
      accountType: actor.accountType, internalRole: actor.internalRole,
      actorUserId: actor.userId, investorUserId: actor.userId,
    })) throw new Error("Investor account required");
    const sql = await getSql();
    const rows = await sql<Parameters<typeof mapDeal>[0] & { investor_user_id: string }>`
      select d.id, d.title_id, t.name as title_name, d.stage,
        d.proposal_amount_paise, d.verified_funding_amount_paise, d.participation_percent,
        d.investment_reference, d.term_sheet_document_id, d.executed_agreement_document_id,
        d.funding_evidence_reference, d.created_at, d.updated_at, d.investor_user_id
      from bridge_investor_deals d join bridge_titles t on t.id=d.title_id
      where d.investor_user_id=${actor.userId}
      order by d.updated_at desc limit 200
    `;
    return { deals: rows.filter((row) => canInvestorReadDeal({
      accountType: actor.accountType, internalRole: actor.internalRole,
      actorUserId: actor.userId, investorUserId: row.investor_user_id,
    })).map(mapDeal) };
  });

/** Super Admin pipeline includes enquiry and owner context for Bridge mediation. */
export const listAdminInvestorDeals = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const rows = await sql<Parameters<typeof mapDeal>[0] & {
      investor_user_id: string; investor_name: string | null; investor_email: string | null;
    }>`
      select d.id, d.title_id, t.name as title_name, d.stage,
        d.proposal_amount_paise, d.verified_funding_amount_paise, d.participation_percent,
        d.investment_reference, d.term_sheet_document_id, d.executed_agreement_document_id,
        d.funding_evidence_reference, d.created_at, d.updated_at,
        d.investor_user_id, p.display_name as investor_name, p.email as investor_email
      from bridge_investor_deals d
      join bridge_titles t on t.id=d.title_id
      join bridge_profiles p on p.user_id=d.investor_user_id
      order by d.updated_at desc limit 300
    `;
    return { deals: rows.map((row) => ({ ...mapDeal(row), investorUserId: row.investor_user_id,
      investorName: row.investor_name, investorEmail: row.investor_email })) };
  });

/** Convert an approved investor-channel enquiry into a tracked deal; never auto-accept. */
export const createInvestorDealFromEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ enquiryId: z.string().uuid(), note: z.string().trim().min(4).max(2000) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [enquiry] = await tx<{
        id: string; title_id: string; enquirer_user_id: string; account_type: string;
        access_status: string | null;
      }>`
        select e.id,e.title_id,e.enquirer_user_id,p.account_type,a.status as access_status
        from bridge_channel_enquiries e
        join bridge_profiles p on p.user_id=e.enquirer_user_id
        left join bridge_channel_access a on a.user_id=e.enquirer_user_id and a.channel='investor'
        where e.id=${data.enquiryId} and e.channel='investor'
        for update of e
      `;
      if (!enquiry || enquiry.account_type !== "investor" || enquiry.access_status !== "approved") {
        throw new Error("An enquiry from an approved investor account is required.");
      }
      const [existing] = await tx<{ id: string }>`
        select id from bridge_investor_deals where source_enquiry_id=${enquiry.id} limit 1
      `;
      if (existing) return { dealId: existing.id, created: false };
      const [deal] = await tx<{ id: string }>`
        insert into bridge_investor_deals
          (title_id,investor_user_id,source_enquiry_id,stage,created_by)
        values (${enquiry.title_id},${enquiry.enquirer_user_id},${enquiry.id},'INTEREST_RECEIVED',${actor.userId})
        returning id
      `;
      await tx`
        insert into bridge_investor_deal_events (deal_id,from_stage,to_stage,note,actor_user_id)
        values (${deal.id},null,'INTEREST_RECEIVED',${data.note},${actor.userId})
      `;
      await tx`
        insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
        values (${actor.userId},'investor.deal_created','bridge_title',${enquiry.title_id},
          ${JSON.stringify({ dealId: deal.id, enquiryId: enquiry.id })})
      `;
      return { dealId: deal.id, created: true };
    });
  });

const transitionSchema = z.object({
  dealId: z.string().uuid(),
  to: z.enum(STAGES),
  note: z.string().trim().min(4).max(2000),
  proposalAmountPaise: z.number().int().positive().max(100_000_000_000).optional(),
  participationPercent: z.number().min(0).max(100).optional(),
  investmentReference: z.string().trim().min(1).max(120).optional(),
  termSheetDocumentId: z.string().trim().min(8).max(160).optional(),
  executedAgreementDocumentId: z.string().trim().min(8).max(160).optional(),
  fundingEvidenceReference: z.string().trim().min(4).max(200).optional(),
  verifiedFundingAmountPaise: z.number().int().positive().max(100_000_000_000).optional(),
});

/** Super Admin advances one deal with evidence; no payment or signing action is triggered. */
export const advanceInvestorDeal = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(transitionSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [deal] = await tx<{
        id: string; title_id: string; investor_user_id: string; stage: InvestorDealStage;
        executed_agreement_document_id: string | null;
      }>`
        select id,title_id,investor_user_id,stage,executed_agreement_document_id
        from bridge_investor_deals where id=${data.dealId} for update
      `;
      if (!deal) throw new Error("Investor deal not found");
      const executedAgreementDocumentId =
        data.executedAgreementDocumentId ?? deal.executed_agreement_document_id;

      // A string reference alone is not proof of an executed agreement.
      // Require a verified, non-revoked Bridge vault document linked to this exact title.
      if (["AGREEMENT_EXECUTED", "FUNDING_PENDING", "FUNDED"].includes(data.to)) {
        if (!executedAgreementDocumentId) {
          throw new Error("A verified, title-linked executed agreement is required.");
        }
        const [agreementEvidence] = await tx<{ id: string }>`
          select d.id
          from bridge_creator_documents d
          join bridge_title_document_links l on l.document_id = d.id
          where d.id = ${executedAgreementDocumentId}
            and l.title_id = ${deal.title_id}
            and l.evidence_type = 'DISTRIBUTION_AGREEMENT'
            and d.document_type = 'DISTRIBUTION_AGREEMENT'
            and d.status = 'VERIFIED'
            and d.revoked_at is null
          limit 1
        `;
        if (!agreementEvidence) {
          throw new Error("Executed agreement must be verified in the Bridge document vault and linked to this title.");
        }
      }

      const policy = canTransitionInvestorDeal({
        from: deal.stage, to: data.to, note: data.note,
        executedAgreementDocumentId,
        fundingEvidenceReference: data.fundingEvidenceReference,
        verifiedFundingAmountPaise: data.verifiedFundingAmountPaise,
        fundingVerifiedBy: data.to === "FUNDED" ? actor.userId : null,
      });
      if (!policy.allowed) throw new Error(policy.reason ?? "Investor deal transition rejected");
      await tx`
        update bridge_investor_deals set
          stage=${data.to},
          proposal_amount_paise=coalesce(${data.proposalAmountPaise ?? null},proposal_amount_paise),
          participation_percent=coalesce(${data.participationPercent ?? null},participation_percent),
          investment_reference=coalesce(${data.investmentReference ?? null},investment_reference),
          term_sheet_document_id=coalesce(${data.termSheetDocumentId ?? null},term_sheet_document_id),
          executed_agreement_document_id=coalesce(${executedAgreementDocumentId},executed_agreement_document_id),
          funding_evidence_reference=case when ${data.to}='FUNDED' then ${data.fundingEvidenceReference ?? null} else funding_evidence_reference end,
          verified_funding_amount_paise=case when ${data.to}='FUNDED' then ${data.verifiedFundingAmountPaise ?? null} else verified_funding_amount_paise end,
          funding_verified_by=case when ${data.to}='FUNDED' then ${actor.userId} else funding_verified_by end,
          funding_verified_at=case when ${data.to}='FUNDED' then now() else funding_verified_at end,
          updated_at=now()
        where id=${deal.id}
      `;
      await tx`
        insert into bridge_investor_deal_events
          (deal_id,from_stage,to_stage,note,evidence_reference,actor_user_id)
        values (${deal.id},${deal.stage},${data.to},${data.note},
          ${data.fundingEvidenceReference ?? data.executedAgreementDocumentId ?? data.termSheetDocumentId ?? null},
          ${actor.userId})
      `;
      await tx`
        insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
        values (${actor.userId},'investor.deal_advanced','bridge_title',${deal.title_id},
          ${JSON.stringify({ dealId: deal.id, from: deal.stage, to: data.to })})
      `;
      return { dealId: deal.id, stage: data.to };
    });
  });
