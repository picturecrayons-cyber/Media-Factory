import { createHash } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { canAccessDashboard } from "./rbac";

const periodInput = z.object({
  titleId: z.string().min(8),
  periodStart: z.string().datetime(),
  periodEnd: z.string().datetime(),
}).refine((data) => new Date(data.periodEnd) > new Date(data.periodStart), {
  message: "Period end must be after period start",
  path: ["periodEnd"],
});

type LedgerRow = {
  id: string;
  payment_id: string | null;
  entry_type: string;
  amount_paise: number;
  currency: string;
  reference: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

export const createTvodReconciliationSnapshot = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(periodInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessDashboard(actor)) throw new Error("Super Admin access required");
    const sql = await getSql();
    const [title] = await sql<{ id: string; name: string }>`
      select id,name from bridge_titles where id = ${data.titleId} limit 1
    `;
    if (!title) throw new Error("Title not found");
    const ledger = await sql<LedgerRow>`
      select id::text,payment_id,entry_type,amount_paise,currency,reference,metadata,created_at::text
      from bridge_financial_ledger
      where title_id = ${data.titleId}
        and created_at >= ${data.periodStart}::timestamptz
        and created_at < ${data.periodEnd}::timestamptz
      order by created_at,id
    `;
    const payments = await sql<{
      id: string; purpose: string; status: string; amount_paise: number; currency: string;
      provider_fee_paise: number | null; provider_tax_paise: number | null;
      refunded_amount_paise: number; chargeback_amount_paise: number; verified_at: string | null;
    }>`
      select id,purpose,status,amount_paise,currency,provider_fee_paise,provider_tax_paise,
        refunded_amount_paise,chargeback_amount_paise,verified_at::text
      from bridge_payments
      where title_id = ${data.titleId}
        and created_at >= ${data.periodStart}::timestamptz
        and created_at < ${data.periodEnd}::timestamptz
      order by created_at,id
    `;
    const [grant] = await sql<{ id: string; evidence: Array<Record<string, unknown>> | null; media: string[] | null }>`
      select id::text,evidence,media from bridge_rights_grants
      where title_id = ${data.titleId} and status = 'VALID'
        and window_start <= ${data.periodStart}::timestamptz
        and window_end >= ${data.periodEnd}::timestamptz
        and media @> '["TVOD"]'::jsonb
      order by created_at desc limit 1
    `;
    const terms = grant?.evidence?.map((item) => item.commercialTerms as Record<string, unknown> | undefined).find(Boolean);
    const amount = (type: string) => ledger.filter((row) => row.entry_type === type).reduce((sum, row) => sum + Number(row.amount_paise), 0);
    const providerFeesFromPayments = payments.reduce((sum, row) => sum + Number(row.provider_fee_paise ?? 0), 0);
    const providerFeeTaxFromPayments = payments.reduce((sum, row) => sum + Number(row.provider_tax_paise ?? 0), 0);
    const refundedFromPayments = payments.reduce((sum, row) => sum + Number(row.refunded_amount_paise ?? 0), 0);
    const chargebacksFromPayments = payments.reduce((sum, row) => sum + Number(row.chargeback_amount_paise ?? 0), 0);
    const snapshot = {
      title: { id: title.id, name: title.name },
      period: { start: data.periodStart, end: data.periodEnd },
      source: {
        ledgerRows: ledger.length,
        paymentRows: payments.length,
        verifiedPaymentRows: payments.filter((row) => row.status === "captured" && row.verified_at).length,
        ledgerEntryIds: ledger.map((row) => row.id),
      },
      totalsPaise: {
        revenue: amount("REVENUE"),
        refunds: amount("REFUND") || refundedFromPayments,
        tax: amount("TAX"),
        providerFees: amount("PAYMENT_FEE") || providerFeesFromPayments,
        providerFeeTax: providerFeeTaxFromPayments,
        chargebacks: amount("CHARGEBACK") || chargebacksFromPayments,
        settlements: amount("SETTLEMENT"),
      },
      paymentEvidence: payments.map((row) => ({
        paymentId: row.id, purpose: row.purpose, status: row.status,
        amountPaise: Number(row.amount_paise), currency: row.currency,
        providerFeePaise: row.provider_fee_paise == null ? null : Number(row.provider_fee_paise),
        providerTaxPaise: row.provider_tax_paise == null ? null : Number(row.provider_tax_paise),
        refundedAmountPaise: Number(row.refunded_amount_paise),
        chargebackAmountPaise: Number(row.chargeback_amount_paise),
        verified: row.status === "captured" && Boolean(row.verified_at),
      })),
      applicableGrant: grant ? { id: grant.id, exploitation: grant.media ?? [] } : null,
      contractTerms: terms ? {
        rightsOwnerSharePct: terms.rightsOwnerSharePct ?? null,
        distributorSharePct: terms.distributorSharePct ?? null,
        exploitationModel: terms.exploitationModel ?? null,
        agreementVersion: terms.agreementVersion ?? null,
      } : null,
      allocation: {
        status: "NOT_CALCULATED",
        reason: "A contract-defined allocation basis and independently verified agreement are required before creator/distributor amounts can be calculated.",
      },
      settlement: {
        status: "UNVERIFIED",
        note: "Snapshot is not a payout instruction. External settlement evidence and independent reconciliation are still required.",
      },
    };
    const canonical = JSON.stringify({ ledger: ledger.map((row) => [row.id, row.entry_type, row.amount_paise]), payments: payments.map((row) => [row.id, row.status, row.amount_paise, row.provider_fee_paise, row.provider_tax_paise, row.refunded_amount_paise, row.chargeback_amount_paise]) });
    const sourceHash = createHash("sha256").update(canonical).digest("hex");
    const [saved] = await sql<{ id: string; created_at: string }>`
      insert into bridge_tvod_reconciliation_snapshots(title_id,period_start,period_end,source_hash,status,snapshot,created_by)
      values (${data.titleId},${data.periodStart},${data.periodEnd},${sourceHash},'UNVERIFIED',${JSON.stringify(snapshot)}::jsonb,${actor.userId})
      on conflict (title_id,period_start,period_end,source_hash) do nothing
      returning id::text,created_at::text
    `;
    const [existing] = saved ? [saved] : await sql<{ id: string; created_at: string }>`
      select id::text,created_at::text from bridge_tvod_reconciliation_snapshots
      where title_id=${data.titleId} and period_start=${data.periodStart}::timestamptz
        and period_end=${data.periodEnd}::timestamptz and source_hash=${sourceHash} limit 1
    `;
    return { id: existing.id, createdAt: existing.created_at, status: "UNVERIFIED" as const, sourceHash, snapshot };
  });

export const listTvodReconciliationSnapshots = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), limit: z.number().int().min(1).max(20).default(5) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessDashboard(actor)) throw new Error("Super Admin access required");
    const sql = await getSql();
    const rows = await sql<{ id: string; period_start: string; period_end: string; source_hash: string; status: string; snapshot: Record<string, unknown>; created_at: string }>`
      select id::text,period_start::text,period_end::text,source_hash,status,snapshot,created_at::text
      from bridge_tvod_reconciliation_snapshots where title_id=${data.titleId}
      order by created_at desc limit ${data.limit}
    `;
    return { snapshots: rows };
  });
