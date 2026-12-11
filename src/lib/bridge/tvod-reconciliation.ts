import { createHash } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { canAccessDashboard } from "./rbac";
import { writeAudit } from "./audit";
import { bridgeEnv } from "./env";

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
        and payment_id in (
          select bp.id from bridge_payments bp
          where bp.title_id = ${data.titleId}
            and bp.provider_payment_id in (
              select e.razorpay_payment_id from loop_payment_events e
              left join loop_titles lt on lt.id::text = e.payload->>'title_id'
              left join bridge_payments linked_payment on linked_payment.provider_payment_id = e.razorpay_payment_id
              where lt.bridge_title_id = ${data.titleId} or linked_payment.title_id = ${data.titleId}
            )
        )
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
        and provider_payment_id in (
          select e.razorpay_payment_id from loop_payment_events e
          left join loop_titles lt on lt.id::text = e.payload->>'title_id'
          where lt.bridge_title_id = ${data.titleId}
             or e.razorpay_payment_id in (
               select p.provider_payment_id from bridge_payments p where p.title_id = ${data.titleId}
             )
        )
        and created_at >= ${data.periodStart}::timestamptz
        and created_at < ${data.periodEnd}::timestamptz
      order by created_at,id
    `;
    const loopEvents = await sql<{
      event_id: string; event_name: string; razorpay_payment_id: string | null; status: string;
      payload: Record<string, unknown>; received_at: string; processed_at: string | null;
    }>`
      select distinct e.event_id,e.event_name,e.razorpay_payment_id,e.status,e.payload,
        e.received_at::text,e.processed_at::text
      from loop_payment_events e
      left join loop_titles lt on lt.id::text = e.payload->>'title_id'
      left join bridge_payments bp on bp.provider_payment_id = e.razorpay_payment_id
      where (lt.bridge_title_id = ${data.titleId} or bp.title_id = ${data.titleId})
        and e.received_at >= ${data.periodStart}::timestamptz
        and e.received_at < ${data.periodEnd}::timestamptz
      order by e.event_id
    `;
    const providerEvidence: Array<{
      paymentId: string; orderId: string | null; status: string | null; currency: string | null;
      amountPaise: number | null; refundedAmountPaise: number | null; feePaise: number | null;
      feeTaxPaise: number | null; verified: boolean; feesVerified: boolean; reason: string;
    }> = [];
    const razorpayKey = bridgeEnv.razorpayKeyId();
    const razorpaySecret = bridgeEnv.razorpayKeySecret();
    const eligibleLoopPaymentCount = new Set(loopEvents.filter((event) =>
      event.razorpay_payment_id && ["captured", "processed", "refunded"].includes(event.status)
    ).map((event) => event.razorpay_payment_id)).size;
    const uniqueLoopPayments = [...new Map(loopEvents.filter((event) =>
      event.razorpay_payment_id && ["captured", "processed", "refunded"].includes(event.status)
    ).map((event) => [event.razorpay_payment_id!, event])).values()];
    for (let offset = 0; offset < uniqueLoopPayments.length; offset += 3) {
      const batch = await Promise.all(uniqueLoopPayments.slice(offset, offset + 3).map(async (event) => {
        const paymentId = event.razorpay_payment_id!;
        const expectedOrderId = typeof event.payload.order_id === "string" ? event.payload.order_id : null;
        const unavailable = (reason: string) => ({
          paymentId, orderId: expectedOrderId, status: null, currency: null,
          amountPaise: null, refundedAmountPaise: null, feePaise: null, feeTaxPaise: null,
          verified: false, feesVerified: false, reason,
        });
        if (!razorpayKey || !razorpaySecret) return unavailable("Razorpay read-only verification is not configured.");
        try {
          const response = await fetch("https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId), {
            headers: { Authorization: "Basic " + Buffer.from(razorpayKey + ":" + razorpaySecret).toString("base64") },
            signal: AbortSignal.timeout(4000),
          });
          if (!response.ok) return unavailable("Provider payment lookup did not return a successful response.");
          const payment = await response.json() as {
            id?: string; order_id?: string; status?: string; currency?: string;
            amount?: number; amount_refunded?: number; fee?: number; tax?: number;
          };
          const identityOk = payment.id === paymentId && (!expectedOrderId || payment.order_id === expectedOrderId);
          const amountOk = Number.isSafeInteger(payment.amount) && Number(payment.amount) >= 0;
          const refundAmountOk = Number.isSafeInteger(payment.amount_refunded) && Number(payment.amount_refunded) >= 0;
          const verified = identityOk && amountOk && refundAmountOk && payment.currency === "INR" && ["captured", "refunded"].includes(payment.status ?? "");
          const feesVerified = verified && Number.isSafeInteger(payment.fee) && Number(payment.fee) >= 0 && Number.isSafeInteger(payment.tax) && Number(payment.tax) >= 0 && Number(payment.fee) >= Number(payment.tax);
          return {
            paymentId, orderId: payment.order_id ?? expectedOrderId, status: payment.status ?? null, currency: payment.currency ?? null,
            amountPaise: verified ? Number(payment.amount) : null,
            refundedAmountPaise: verified && Number.isSafeInteger(payment.amount_refunded) ? Number(payment.amount_refunded) : null,
            feePaise: feesVerified ? Number(payment.fee) : null,
            feeTaxPaise: feesVerified ? Number(payment.tax) : null,
            verified,
            feesVerified,
            reason: !verified ? "Provider payment evidence did not satisfy identity, status, currency, amount and refund checks." : feesVerified ? "Provider payment identity, order, amount, refund, fee and fee-tax verified." : "Payment verified; provider fee or fee-tax is not yet available.",
          };
        } catch {
          return unavailable("Provider payment lookup failed or timed out.");
        }
      }));
      providerEvidence.push(...batch);
    }
    const entitlements = await sql<{
      access_type: string; purchased_at: string; expires_at: string | null;
      payment_transaction_id: string; status: string;
    }>`
      select e.access_type,e.purchased_at::text,e.expires_at::text,e.payment_transaction_id,e.status
      from loop_user_tvod_entitlements e
      join loop_titles lt on lt.id = e.title_id
      where lt.bridge_title_id = ${data.titleId}
        and e.purchased_at >= ${data.periodStart}::timestamptz
        and e.purchased_at < ${data.periodEnd}::timestamptz
      order by e.purchased_at,e.id
    `;
    const [grant] = await sql<{ id: string; evidence: Array<Record<string, unknown>> | null; media: string[] | null }>`
      select id::text,evidence,media from bridge_rights_grants
      where title_id = ${data.titleId} and status = 'VALID'
        and window_start <= ${data.periodStart}::timestamptz
        and window_end >= ${data.periodEnd}::timestamptz
        and media @> '["TVOD"]'::jsonb
      order by created_at desc limit 1
    `;
    const [approvedLicense] = grant ? await sql<{
      id: string;
      rights_owner_share_percent: number | string | null;
      distributor_share_percent: number | string | null;
      approved_rights_model: string;
      approved_term_type: string;
      agreement_document_id: string;
    }>`
      select l.id::text,l.rights_owner_share_percent,l.distributor_share_percent,
        l.approved_rights_model,l.approved_term_type,l.agreement_document_id
      from bridge_title_licenses l
      where l.title_id=${data.titleId} and l.rights_grant_id=${grant.id}
        and l.status in ('APPROVED','AUTHORIZED')
        and l.owner_accepted_at is not null and l.approved_at is not null and l.approved_by is not null
        and l.agreement_document_id is not null
        and l.effective_at <= ${data.periodStart}::timestamptz
        and l.expires_at >= ${data.periodEnd}::timestamptz
        and exists (
          select 1 from bridge_legal_evidence_reviews r
          where r.title_id=l.title_id and r.source_kind='creator_document'
            and r.document_id=l.agreement_document_id and r.decision='ACCEPTED_AS_EVIDENCE'
        )
        and exists (
          select 1 from bridge_title_document_links dl
          join bridge_legal_evidence_reviews r on r.title_id=dl.title_id and r.document_id=dl.document_id
          where dl.title_id=l.title_id
            and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
            and r.source_kind='creator_document' and r.decision='ACCEPTED_AS_EVIDENCE'
        )
      order by l.approved_at desc limit 1
    ` : [];

    const amount = (type: string) => ledger.filter((row) => row.entry_type === type).reduce((sum, row) => sum + Number(row.amount_paise), 0);
    const verifiedProvider = providerEvidence.filter((row) => row.verified);
    const providerFeesFromPayments = verifiedProvider.reduce((sum, row) => sum + (splitProviderFeeAndTax(Number(row.feePaise), Number(row.feeTaxPaise))?.feeExcludingTaxPaise ?? 0), 0);
    const providerFeeTaxFromPayments = verifiedProvider.reduce((sum, row) => sum + Number(row.feeTaxPaise ?? 0), 0);
    const refundedFromPayments = verifiedProvider.reduce((sum, row) => sum + Number(row.refundedAmountPaise ?? 0), 0);
    const chargebacksFromPayments = payments.reduce((sum, row) => sum + Number(row.chargeback_amount_paise ?? 0), 0);
    const grossFromProvider = verifiedProvider.reduce((sum, row) => sum + Number(row.amountPaise ?? 0), 0);
    const providerEvidenceComplete = providerEvidence.length > 0 && providerEvidence.length === eligibleLoopPaymentCount && verifiedProvider.length === providerEvidence.length;
    const providerFeeEvidenceComplete = providerEvidenceComplete && verifiedProvider.every((row) => row.feesVerified);
    const revenueTotal = providerEvidenceComplete ? grossFromProvider : amount("REVENUE");
    const refundTotal = providerEvidenceComplete ? refundedFromPayments : amount("REFUND");
    const taxTotal = amount("TAX");
    const providerFeeTotal = providerFeeEvidenceComplete ? providerFeesFromPayments : amount("PAYMENT_FEE");
    const providerFeeTaxTotal = providerFeeEvidenceComplete ? providerFeeTaxFromPayments : 0;
    const chargebackTotal = amount("CHARGEBACK") || chargebacksFromPayments;
    const snapshot = {
      title: { id: title.id, name: title.name },
      period: { start: data.periodStart, end: data.periodEnd },
      source: {
        ledgerRows: ledger.length,
        paymentRows: payments.length,
        verifiedPaymentRows: payments.filter((row) => row.status === "captured" && row.verified_at).length,
        verifiedProviderPayments: verifiedProvider.length,
        providerEvidenceComplete,
        providerFeeEvidenceComplete,
        loopPaymentEvents: loopEvents.length,
        providerCheckLimit: 6,
        loopEntitlements: entitlements.length,
        ledgerEntryIds: ledger.map((row) => row.id),
      },
      totalsPaise: {
        revenue: revenueTotal,
        refunds: refundTotal,
        tax: taxTotal,
        providerFees: providerFeeTotal,
        providerFeeTax: providerFeeTaxTotal,
        chargebacks: chargebackTotal,
        settlements: amount("SETTLEMENT"),
        netAfterRecordedDeductions: revenueTotal - refundTotal - taxTotal - providerFeeTotal - providerFeeTaxTotal - chargebackTotal,
      },
      loopPaymentEvents: loopEvents.map((event) => ({
        eventId: event.event_id,
        eventName: event.event_name,
        providerPaymentId: event.razorpay_payment_id,
        status: event.status,
        titleId: typeof event.payload.title_id === "string" ? event.payload.title_id : null,
        orderId: typeof event.payload.order_id === "string" ? event.payload.order_id : null,
        refundId: typeof event.payload.refund_id === "string" ? event.payload.refund_id : null,
        receivedAt: event.received_at,
        processedAt: event.processed_at,
      })),
      entitlementEvidence: entitlements.map((row) => ({
        accessType: row.access_type,
        purchasedAt: row.purchased_at,
        expiresAt: row.expires_at,
        paymentTransactionId: row.payment_transaction_id,
        status: row.status,
      })),
      providerEvidence,
      paymentEvidence: payments.map((row) => ({
        paymentId: row.id, purpose: row.purpose, status: row.status,
        amountPaise: Number(row.amount_paise), currency: row.currency,
        providerFeePaise: row.provider_fee_paise == null ? null : Number(row.provider_fee_paise),
        providerTaxPaise: row.provider_tax_paise == null ? null : Number(row.provider_tax_paise),
        refundedAmountPaise: Number(row.refunded_amount_paise),
        chargebackAmountPaise: Number(row.chargeback_amount_paise),
        verified: row.status === "captured" && Boolean(row.verified_at),
      })),
      applicableGrant: grant ? { id: grant.id, exploitation: grant.media ?? [], ownerAcceptedLicenceVerified: Boolean(approvedLicense) } : null,
      contractTerms: approvedLicense ? {
        rightsOwnerSharePct: approvedLicense.rights_owner_share_percent == null ? null : Number(approvedLicense.rights_owner_share_percent),
        distributorSharePct: approvedLicense.distributor_share_percent == null ? null : Number(approvedLicense.distributor_share_percent),
        approvedRightsModel: approvedLicense.approved_rights_model,
        approvedTermType: approvedLicense.approved_term_type,
        agreementDocumentId: approvedLicense.agreement_document_id,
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
    const canonical = JSON.stringify({ ledger: ledger.map((row) => [row.id, row.entry_type, row.amount_paise]), payments: payments.map((row) => [row.id, row.status, row.amount_paise, row.provider_fee_paise, row.provider_tax_paise, row.refunded_amount_paise, row.chargeback_amount_paise]), loopEvents: loopEvents.map((row) => [row.event_id, row.status, row.razorpay_payment_id, row.payload]), providerEvidence: providerEvidence.map((row) => [row.paymentId,row.orderId,row.status,row.amountPaise,row.refundedAmountPaise,row.feePaise,row.feeTaxPaise,row.verified,row.feesVerified]), entitlements: entitlements.map((row) => [row.payment_transaction_id, row.status, row.purchased_at, row.expires_at]), approvedLicense: approvedLicense ? [approvedLicense.id,approvedLicense.rights_owner_share_percent,approvedLicense.distributor_share_percent] : null });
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
    await writeAudit({
      actorUserId: actor.userId,
      action: "finance.tvod_reconciliation.snapshot_create",
      entityType: "bridge_tvod_reconciliation_snapshot",
      entityId: existing.id,
      metadata: { titleId: data.titleId, periodStart: data.periodStart, periodEnd: data.periodEnd, sourceHash, status: "UNVERIFIED" },
    });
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
    const rows = await sql<{ id: string; period_start: string; period_end: string; source_hash: string; status: string; snapshot_json: string; created_at: string }>`
      select id::text,period_start::text,period_end::text,source_hash,status,snapshot::text as snapshot_json,created_at::text
      from bridge_tvod_reconciliation_snapshots where title_id=${data.titleId}
      order by created_at desc limit ${data.limit}
    `;
    return { snapshots: rows };
  });


export const listTvodSettlementDocuments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessDashboard(actor)) throw new Error("Super Admin access required");
    const sql = await getSql();
    const documents = await sql<{ id: string; file_name: string; document_type: string; verified_at: string | null }>`
      select d.id,d.file_name,d.document_type,d.verified_at::text
      from bridge_creator_documents d
      join bridge_title_document_links dl on dl.document_id=d.id
      where dl.title_id=${data.titleId} and d.status='VERIFIED' and d.revoked_at is null
      order by d.verified_at desc nulls last,d.created_at desc
    `;
    return { documents };
  });

export function splitProviderFeeAndTax(feePaise: number, taxPaise: number) {
  if (
    !Number.isSafeInteger(feePaise) || feePaise < 0 ||
    !Number.isSafeInteger(taxPaise) || taxPaise < 0 ||
    feePaise < taxPaise
  ) return null;
  return { feeExcludingTaxPaise: feePaise - taxPaise, taxPaise };
}

const settlementEvidenceInput = z.object({
  snapshotId: z.string().uuid(),
  titleId: z.string().min(8),
  provider: z.enum(["RAZORPAY", "BANK", "OTHER"]),
  externalReference: z.string().trim().min(1).max(200),
  amountPaise: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  settledAt: z.string().datetime(),
  evidenceDocumentId: z.string().min(8),
  notes: z.string().max(2000).nullable().optional(),
});

export const recordTvodSettlementEvidence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(settlementEvidenceInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessDashboard(actor)) throw new Error("Super Admin access required");
    const sql = await getSql();
    const [snapshot] = await sql<{ id: string; title_id: string }>`
      select id::text,title_id from bridge_tvod_reconciliation_snapshots
      where id=${data.snapshotId}::uuid and title_id=${data.titleId} limit 1
    `;
    if (!snapshot) throw new Error("TVOD reconciliation snapshot not found for this title");
    const [document] = await sql<{ id: string }>`
      select d.id
      from bridge_creator_documents d
      join bridge_title_document_links dl on dl.document_id=d.id
      where d.id=${data.evidenceDocumentId} and dl.title_id=${data.titleId}
        and d.status='VERIFIED' and d.revoked_at is null
      limit 1
    `;
    if (!document) throw new Error("Attach an existing verified, title-linked settlement evidence document");
    const [saved] = await sql<{ id: string; created_at: string }>`
      insert into bridge_tvod_settlement_evidence(
        snapshot_id,title_id,provider,external_reference,amount_paise,currency,settled_at,
        evidence_document_id,notes,status,created_by
      ) values (
        ${data.snapshotId}::uuid,${data.titleId},${data.provider},${data.externalReference},
        ${data.amountPaise},'INR',${data.settledAt}::timestamptz,
        ${data.evidenceDocumentId},${data.notes ?? null},'UNVERIFIED',${actor.userId}
      )
      on conflict (snapshot_id,external_reference,evidence_document_id) do nothing
      returning id::text,created_at::text
    `;
    const [existing] = saved ? [saved] : await sql<{ id: string; created_at: string }>`
      select id::text,created_at::text from bridge_tvod_settlement_evidence
      where snapshot_id=${data.snapshotId}::uuid and external_reference=${data.externalReference}
        and evidence_document_id=${data.evidenceDocumentId} limit 1
    `;
    await writeAudit({
      actorUserId: actor.userId,
      action: "finance.tvod_settlement_evidence.record",
      entityType: "bridge_tvod_settlement_evidence",
      entityId: existing.id,
      metadata: { snapshotId: data.snapshotId, titleId: data.titleId, provider: data.provider, status: "UNVERIFIED" },
    });
    return { id: existing.id, createdAt: existing.created_at, status: "UNVERIFIED" as const };
  });

export const listTvodSettlementEvidence = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ snapshotId: z.string().uuid(), limit: z.number().int().min(1).max(20).default(10) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessDashboard(actor)) throw new Error("Super Admin access required");
    const sql = await getSql();
    const evidence = await sql<{
      id: string; provider: string; external_reference: string; amount_paise: number;
      currency: string; settled_at: string; evidence_document_id: string; file_name: string;
      notes: string | null; status: string; created_at: string;
    }>`
      select e.id::text,e.provider,e.external_reference,e.amount_paise,e.currency,e.settled_at::text,
        e.evidence_document_id,d.file_name,e.notes,e.status,e.created_at::text
      from bridge_tvod_settlement_evidence e
      join bridge_creator_documents d on d.id=e.evidence_document_id
      where e.snapshot_id=${data.snapshotId}::uuid
      order by e.created_at desc limit ${data.limit}
    `;
    return { evidence };
  });
