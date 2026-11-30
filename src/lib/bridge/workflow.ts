import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle, canOperateOnTitle, hasPermission, type Actor } from "./rbac";
import { loadTitle } from "./titles";
import { loopLicenseInput, producerSharePaise } from "./workflow-policy";
import { bridgeEnv } from "./env";
import { hasVerifiedMasterAndArtwork } from "./asset-roles";

async function audit(tx: Sql, user: string, title: string, action: string, metadata: object) {
  await tx`insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values (${user},${action},'bridge_title',${title},${JSON.stringify(metadata)})`;
}

// Business drafts are immutable. Approval/rejection is a separate reviewer action.
export async function saveLoopLicense(
  tx: Sql,
  actor: Actor,
  data: z.infer<typeof loopLicenseInput>,
) {
  data = loopLicenseInput.parse(data);
  // Owners may submit only for their own title / Studio organization.
  // Staff draft creation is a separate license capability; neither path grants review.
  const [title] = await tx<{
    owner_user_id: string;
    owner_account_type: string;
    owner_organization_id: string | null;
    status: string;
  }>`select owner_user_id,owner_account_type,owner_organization_id,status from bridge_titles where id=${data.titleId} for update`;
  if (!title) throw new Error("Not found");
  const titleScope = {
    ownerUserId: title.owner_user_id,
    ownerAccountType: title.owner_account_type as "independent_creator" | "studio" | "buyer" | "investor",
    ownerOrganizationId: title.owner_organization_id,
  };
  if (actor.internalRole) {
    assertPermission(actor, "title.license");
  } else if (!canOperateOnTitle(actor, titleScope, "title.update_own")) {
    throw new Error("Forbidden");
  }
  if (title.status !== "RIGHTS_REVIEW") throw new Error("Title must be in RIGHTS_REVIEW");
  if (new Date(data.windowEnd) <= new Date()) throw new Error("License window has expired");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},${data.exclusivity},
      ${JSON.stringify([
        {
          agreementReference: data.agreementReference,
          ownershipReference: data.ownershipReference,
          commercialTerms: {
            rightsOwnerSharePct: data.rightsOwnerSharePct,
            distributorSharePct: data.distributorSharePct,
          },
        },
      ])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  await audit(tx, actor.userId, data.titleId, "license.loop_draft", { grantId: grant.id });
  return { grantId: grant.id };
}

export const submitLoopLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(loopLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => saveLoopLicense(tx, actor, data));
  });

const reviewInput = z.object({
  titleId: z.string().min(8),
  stage: z.enum(["QC", "LEGAL_EVIDENCE", "LEGAL"]),
  decision: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().min(8).max(2000),
  grantId: z.string().uuid().optional(),
  evidenceType: z.enum(["TVOD_DISTRIBUTION_AGREEMENT", "CHAIN_OF_TITLE_AUTHORITY"]).optional(),
});

export async function reviewWorkflow(tx: Sql, actor: Actor, data: z.infer<typeof reviewInput>) {
  data = reviewInput.parse(data);
  assertPermission(
    actor,
    data.stage === "QC"
      ? "title.qc_review"
      : data.stage === "LEGAL_EVIDENCE"
        ? "title.rights_review"
        : "title.approve",
  );
  if (data.stage === "LEGAL_EVIDENCE" && actor.internalRole !== "legal_reviewer")
    throw new Error("Only an assigned Legal Reviewer may accept or reject rights evidence");
  const [title] = await tx<{
    status: string;
    master_key: string | null;
    poster_key: string | null;
  }>`select status,master_key,poster_key from bridge_titles where id=${data.titleId} for update`;
  if (!title) throw new Error("Not found");
  const expected = data.stage === "QC" ? "QC_REVIEW" : "RIGHTS_REVIEW";
  if (title.status !== expected) throw new Error(`Title must be in ${expected}`);
  if (data.stage === "QC") {
    const assets = await tx<{
      id: string;
      kind: string;
      s3_key: string;
    }>`select id,kind,s3_key from bridge_assets where title_id=${data.titleId} and byte_size>0`;
    if (
      data.decision === "APPROVE" &&
      !hasVerifiedMasterAndArtwork(assets, title.master_key, title.poster_key)
    )
      throw new Error("Verified current master and artwork are required");
    await tx`insert into bridge_qc_cases(title_id,status,reviewer_findings,reviewed_by,reviewed_at)
      values (${data.titleId},${data.decision === "APPROVE" ? "PASSED" : "ACTION_REQUIRED"},
      ${JSON.stringify([{ note: data.note, masterKey: title.master_key, posterKey: title.poster_key }])}::jsonb,${actor.userId},now())`;
  } else {
    if (!data.grantId) throw new Error("Select a license draft");
    const [grant] = await tx<{
      status: string;
      grant_type: string;
      territories: string[];
      languages: string[];
      media: string[];
      window_start: string;
      window_end: string;
      exclusivity: string;
      evidence: Array<{
        agreementReference?: string;
        ownershipReference?: string;
        commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number };
      }>;
      sublicensing_allowed: boolean;
      promotional_rights: boolean;
      created_by: string;
    }>`select status,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,
        sublicensing_allowed,promotional_rights,created_by
      from bridge_rights_grants where id=${data.grantId} and title_id=${data.titleId} for update`;
    if (!grant || grant.status !== "DRAFT") throw new Error("License draft is unavailable");
    if (grant.created_by === actor.userId)
      throw new Error("A license author cannot review or approve their own draft");
    const evidenceType = data.evidenceType;
    if (data.stage === "LEGAL_EVIDENCE") {
      if (!evidenceType) throw new Error("Select the exact evidence class being reviewed");
      const evidence = grant.evidence?.[0];
      const reference =
        evidenceType === "TVOD_DISTRIBUTION_AGREEMENT"
          ? evidence?.agreementReference
          : evidence?.ownershipReference;
      if (!reference?.trim()) throw new Error("The selected evidence reference is missing");
      await tx`insert into bridge_legal_cases(title_id,status,classification,evidence,reviewed_by,reviewed_at)
        values (${data.titleId},${data.decision === "APPROVE" ? "APPROVED" : "REJECTED"},
          ${evidenceType},
          ${JSON.stringify([{ grantId: data.grantId, evidenceType, reference, note: data.note }])}::jsonb,
          ${actor.userId},now())`;
      await audit(tx, actor.userId, data.titleId, `rights_evidence.${data.decision.toLowerCase()}`, {
        grantId: data.grantId,
        evidenceType,
      });
      return { status: "RIGHTS_REVIEW" };
    }

    // Final grant approval is a separate Super Admin action. Both evidence classes
    // must have been accepted by a different Legal Reviewer, against this exact grant.
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin approval required");
    const accepted = await tx<{ classification: string; reviewed_by: string }>`select classification,reviewed_by
      from bridge_legal_cases
      where title_id=${data.titleId} and status='APPROVED'
        and evidence->0->>'grantId'=${data.grantId}`;
    const acceptedByClass = new Map(accepted.map((row) => [row.classification, row.reviewed_by]));
    for (const required of ["TVOD_DISTRIBUTION_AGREEMENT", "CHAIN_OF_TITLE_AUTHORITY"]) {
      const reviewer = acceptedByClass.get(required);
      if (!reviewer || reviewer === grant.created_by || reviewer === actor.userId)
        throw new Error(`Independent Legal acceptance missing for ${required}`);
    }
    if (grant.grant_type !== "DISTRIBUTION" ||
        !grant.territories.includes("WORLDWIDE") ||
        !grant.media.includes("CRAYONS_LOOP") ||
        !grant.media.includes("TVOD") ||
        grant.exclusivity !== "NON_EXCLUSIVE" ||
        !grant.window_start || !grant.window_end ||
        new Date(grant.window_start) > new Date() ||
        new Date(grant.window_end) <= new Date() ||
        typeof grant.sublicensing_allowed !== "boolean" || typeof grant.promotional_rights !== "boolean")
      throw new Error("Grant scope, dates, sublicensing or promotional terms are incomplete");
    const terms = grant.evidence?.[0]?.commercialTerms;
    if (typeof terms?.rightsOwnerSharePct !== "number" ||
        typeof terms?.distributorSharePct !== "number" ||
        terms.rightsOwnerSharePct + terms.distributorSharePct !== 100)
      throw new Error("Verified commercial split totaling 100% is required");
    const [qcCase] = await tx<{ status: string }>`select status from bridge_qc_cases
      where title_id=${data.titleId} order by created_at desc limit 1`;
    if (qcCase?.status !== "PASSED") throw new Error("Current QC must be PASSED before rights approval");
    await tx`insert into bridge_legal_cases(title_id,status,classification,evidence,reviewed_by,reviewed_at)
      values (${data.titleId},${data.decision === "APPROVE" ? "APPROVED" : "REJECTED"},
        ${data.decision === "APPROVE" ? "SUPER_ADMIN_FINAL_APPROVAL" : "SUPER_ADMIN_FINAL_REJECTION"},
        ${JSON.stringify([{ grantId: data.grantId, note: data.note }])}::jsonb,${actor.userId},now())`;
    await tx`update bridge_rights_grants
      set status=${data.decision === "APPROVE" ? "VALID" : "REVOKED"}
      where id=${data.grantId}`;
  }
  const next =
    data.decision === "REJECT"
      ? "PREPARING"
      : data.stage === "QC"
        ? "RIGHTS_REVIEW"
        : "LICENSING_READY";
  await tx`update bridge_titles set status=${next},updated_at=now() where id=${data.titleId}`;
  await tx`insert into bridge_title_events(title_id,from_status,to_status,actor_user_id,note) values (${data.titleId},${title.status},${next},${actor.userId},${data.note})`;
  await audit(
    tx,
    actor.userId,
    data.titleId,
    `workflow.${data.stage.toLowerCase()}.${data.decision.toLowerCase()}`,
    { grantId: data.grantId ?? null },
  );
  return { status: next };
}

// Owner-safe draft selector: exposes only identifiers and workflow state, never evidence references or reviewer notes.
export const getOwnerDraftGrants = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "title.update_own")) throw new Error("Not found");
    const sql = await getSql();
    return sql<{ id: string; status: string; created_at: string | Date }>`select id,status,created_at
      from bridge_rights_grants where title_id=${data.titleId} and status='DRAFT'
      order by created_at desc`.then((rows) =>
        rows.map((row) => ({ id: row.id, status: row.status, createdAt: new Date(row.created_at).toISOString() })),
      );
  });

export const reviewTitleWorkflow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reviewInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => reviewWorkflow(tx, actor, data));
  });

export const getTitleWorkflow = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (
      !title ||
      !canReadTitle(actor, title) ||
      (!actor.internalRole && actor.accountType === "buyer")
    )
      throw new Error("Not found");
    const sql = await getSql();
    const canReviewRights = hasPermission(actor, "title.rights_review");
    // Never load or serialize grant identifiers, evidence references, or commercial
    // terms for ordinary Creator/Studio/Buyer sessions.
    const grants = canReviewRights
      ? await sql<{
          id: string;
          status: string;
          territories: string[];
          languages: string[];
          window_start: string | Date;
          window_end: string | Date;
          exclusivity: string;
          evidence: Array<{
            agreementReference?: string;
            ownershipReference?: string;
            commercialTerms?: { rightsOwnerSharePct: number; distributorSharePct: number };
          }>;
        }>`select id,status,territories,languages,window_start,window_end,exclusivity,evidence from bridge_rights_grants where title_id=${data.titleId} order by created_at desc`
      : [];
    const licenseSummary = !canReviewRights
      ? await sql<{ status: string; count: number }>`select status,count(*)::int as count from bridge_rights_grants where title_id=${data.titleId} group by status`
      : [];
    const canReadQcFindings = hasPermission(actor, "title.qc_review") || actor.internalRole === "super_admin";
    type QcFinding = { note: string; masterKey: string | null; posterKey: string | null };
    type QcRow = {
      status: string;
      reviewed_at: string | Date;
      reviewer_findings: QcFinding[];
    };
    const qc: QcRow[] = canReadQcFindings
      ? await sql<QcRow>`select status,reviewed_at,reviewer_findings from bridge_qc_cases where title_id=${data.titleId} order by created_at desc limit 1`
      : await sql<QcRow>`select status,reviewed_at from bridge_qc_cases where title_id=${data.titleId} order by created_at desc limit 1`;
    const legal = canReviewRights
      ? await sql<{
          status: string;
          reviewed_at: string | Date;
        }>`select status,reviewed_at from bridge_legal_cases where title_id=${data.titleId} order by created_at desc limit 1`
      : [];
    return {
      licenseSummary,
      grants: grants.map((g) => ({
        ...g,
        window_start: g.window_start ? new Date(g.window_start).toISOString() : "",
        window_end: g.window_end ? new Date(g.window_end).toISOString() : "",
      })),
      qc: qc[0]
        ? {
            status: qc[0].status,
            reviewed_at: new Date(qc[0].reviewed_at).toISOString(),
            reviewer_findings: canReadQcFindings
              ? (qc[0].reviewer_findings ?? []).map((finding) => ({
                  note: String(finding.note),
                  masterKey: finding.masterKey === null ? null : String(finding.masterKey),
                  posterKey: finding.posterKey === null ? null : String(finding.posterKey),
                }))
              : [],
          }
        : null,
      legal: canReviewRights && legal[0]
        ? { ...legal[0], reviewed_at: new Date(legal[0].reviewed_at).toISOString() }
        : null,
    };
  });

// Read canonical, deduplicated captured events; never infer revenue from orders or current title price.
export const getTitleRevenue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "delivery.read_finance", "finance.read"))
      throw new Error("Forbidden");
    const sql = await getSql();
    const rows = await sql<{
      payment_id: string;
      purchased_at: string | Date;
      amount_text: string | null;
      currency: string | null;
      order_id: string | null;
    }>`
      select distinct on(e.razorpay_payment_id) e.razorpay_payment_id as payment_id,coalesce((e.payload->>'purchased_at')::timestamptz,t.purchased_at,e.processed_at,e.received_at) as purchased_at,
        coalesce(e.payload->>'amount',e.payload#>>'{payment,amount}',e.payload#>>'{payload,payment,entity,amount}') as amount_text,
        coalesce(e.payload->>'currency',e.payload#>>'{payment,currency}',e.payload#>>'{payload,payment,entity,currency}') as currency,
        coalesce(e.payload->>'order_id',e.payload->>'razorpay_order_id',e.payload#>>'{payload,payment,entity,order_id}') as order_id
      from loop_payment_events e left join loop_user_tvod_entitlements t on t.payment_transaction_id=e.razorpay_payment_id
      join loop_titles l on l.id::text=coalesce(e.payload->>'title_id',t.title_id::text)
      where l.bridge_title_id=${data.titleId} and e.status in ('captured','processed') and e.razorpay_payment_id is not null
      order by e.razorpay_payment_id,e.received_at desc limit 200`;
    const receipts = rows.map((r) => ({
      paymentId: r.payment_id,
      orderId: r.order_id,
      purchasedAt: new Date(r.purchased_at).toISOString(),
      amountPaise:
        r.currency === "INR" &&
        /^\d+$/.test(r.amount_text ?? "") &&
        Number.isSafeInteger(Number(r.amount_text))
          ? Number(r.amount_text)
          : null,
      currency: r.currency,
    }));
    const settlementEvidence = await sql<{
      id: number;
      metadata: string;
      created_at: string | Date;
    }>`
      select id,metadata,created_at from bridge_audit_logs where entity_type='bridge_title'
        and entity_id=${data.titleId} and action='finance.settlement_evidence' order by created_at desc limit 100`;
    // Bounded provider reads fill gaps in the historical fulfillment ledger.
    // Credentials remain server-side; no order, capture or transfer is created.
    const key = bridgeEnv.razorpayKeyId(),
      secret = bridgeEnv.razorpayKeySecret();
    if (key && secret) {
      for (let i = 0; i < Math.min(receipts.length, 12); i += 3)
        await Promise.all(
          receipts.slice(i, i + 3).map(async (receipt) => {
            if (receipt.amountPaise !== null) return;
            try {
              const response = await fetch(
                `https://api.razorpay.com/v1/payments/${encodeURIComponent(receipt.paymentId)}`,
                {
                  headers: {
                    Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}`,
                  },
                  signal: AbortSignal.timeout(5000),
                },
              );
              if (!response.ok) return;
              const payment = (await response.json()) as {
                id?: string;
                status?: string;
                currency?: string;
                amount?: number;
                amount_refunded?: number;
                order_id?: string;
              };
              if (
                payment.id === receipt.paymentId &&
                receipt.orderId &&
                payment.order_id === receipt.orderId &&
                payment.status === "captured" &&
                payment.currency === "INR" &&
                Number.isSafeInteger(payment.amount) &&
                Number(payment.amount) > 0 &&
                Number(payment.amount_refunded ?? 0) === 0
              ) {
                receipt.amountPaise = Number(payment.amount);
                receipt.currency = "INR";
              }
            } catch {
              /* Missing provider evidence remains visible; never invent an amount. */
            }
          }),
        );
    }
    const approvedLicenses = await sql<{
      window_start: string | Date | null;
      window_end: string | Date | null;
      reviewed_at: string | Date;
      evidence: Array<{ commercialTerms?: { rightsOwnerSharePct: number } }>;
    }>`
      select g.window_start,g.window_end,l.reviewed_at,g.evidence from bridge_rights_grants g
        join bridge_legal_cases l on l.evidence->0->>'grantId'=g.id::text
      where g.title_id=${data.titleId} and l.status='APPROVED'`;
    return {
      receipts: receipts.map((receipt) => {
        const at = new Date(receipt.purchasedAt).getTime();
        const candidates = approvedLicenses.filter(
          (g) =>
            g.window_start &&
            g.window_end &&
            new Date(g.window_start).getTime() <= at &&
            new Date(g.window_end).getTime() > at &&
            new Date(g.reviewed_at).getTime() <= at,
        );
        const share =
          candidates.length === 1
            ? candidates[0].evidence?.[0]?.commercialTerms?.rightsOwnerSharePct
            : null;
        return {
          ...receipt,
          grossProducerSharePaise:
            receipt.amountPaise !== null &&
            typeof share === "number" &&
            Number.isInteger(share) &&
            share >= 0 &&
            share <= 100
              ? producerSharePaise(receipt.amountPaise, share)
              : null,
        };
      }),
      settlementEvidence: settlementEvidence.map((r) => ({
        id: Number(r.id),
        details: z
          .object({
            reference: z.string(),
            invoiceReference: z.string(),
            statementReference: z.string(),
            amountPaise: z.number(),
            currency: z.literal("INR"),
            status: z.literal("EXTERNAL_EVIDENCE_UNVERIFIED"),
          })
          .parse(JSON.parse(r.metadata)),
        recordedAt: new Date(r.created_at).toISOString(),
      })),
      statementStatus: "RECONCILIATION_REQUIRED" as const,
    };
  });

// Records externally executed settlement documents. It never initiates a payout
// or labels the external transfer as provider-verified.
export const recordSettlementEvidence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      titleId: z.string().min(8),
      reference: z.string().trim().min(8).max(160),
      invoiceReference: z.string().trim().min(8).max(500),
      statementReference: z.string().trim().min(8).max(500),
      amountPaise: z.number().int().positive().max(2_000_000_000),
    }),
  )
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.record_settlement");
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    return (await getSql()).transaction(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${`settlement:${data.reference}`},0))`;
      const prior =
        await tx`select id from bridge_audit_logs where action='finance.settlement_evidence'
        and metadata::jsonb->>'reference'=${data.reference} limit 1`;
      if (prior.length) throw new Error("This settlement reference is already recorded");
      await audit(tx, actor.userId, data.titleId, "finance.settlement_evidence", {
        reference: data.reference,
        invoiceReference: data.invoiceReference,
        statementReference: data.statementReference,
        amountPaise: data.amountPaise,
        currency: "INR",
        status: "EXTERNAL_EVIDENCE_UNVERIFIED",
      });
      return { status: "EXTERNAL_EVIDENCE_UNVERIFIED" as const };
    });
  });
