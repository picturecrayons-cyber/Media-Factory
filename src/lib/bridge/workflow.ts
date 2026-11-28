import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle, canOperateOnTitle, type Actor } from "./rbac";
import { assertLicensingReady } from "./licensing-ready";
import { loadTitle } from "./titles";
import { loopLicenseInput, loopLicenseReviewBlockers, titleLegalEvidenceBlockers, producerSharePaise } from "./workflow-policy";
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
  const [title] = await tx<{
    owner_user_id: string;
    owner_account_type: string;
    owner_organization_id: string | null;
    status: string;
  }>`select owner_user_id,owner_account_type,owner_organization_id,status from bridge_titles where id=${data.titleId} for update`;
  if (!title || !actor.emailVerified || actor.internalRole !== "super_admin")
    throw new Error("Verified Super Admin access required to create Loop rights drafts.");
  if (new Date(data.windowEnd) <= new Date()) throw new Error("License window has expired");
  const [intake] = await tx<{ buyer_channels: string[] }>`select buyer_channels from bridge_title_submission_intake where title_id=${data.titleId} limit 1`;
  if (!intake?.buyer_channels?.some((channel) => ["Crayons Loop", "Open to qualified buyers"].includes(channel)))
    throw new Error("The submitted buyer-access scope does not include Crayons Loop.");
  const declarations = await tx<{
    territories: string[];
    languages: string[];
    media: string[];
    window_start: string | Date;
    window_end: string | Date;
    exclusivity: string;
    evidence: Array<{
      type?: string;
      sublicensing?: "ALLOWED" | "PROHIBITED" | "NEGOTIABLE";
      promotionalRights?: "INCLUDED" | "LIMITED" | "EXCLUDED";
    }>;
  }>`select territories,languages,media,window_start,window_end,exclusivity,evidence from bridge_rights_grants where title_id=${data.titleId} order by created_at desc`;
  const declarationRow = declarations.find((row) =>
    (Array.isArray(row.evidence) ? row.evidence : []).some(
      (item) => Boolean(item.type && item.sublicensing && item.promotionalRights),
    ),
  );
  const declaredTerms = declarationRow?.evidence?.find(
    (item) => Boolean(item.type && item.sublicensing && item.promotionalRights),
  );
  if (!declarationRow || !declaredTerms)
    throw new Error("Complete the submitted sublicensing and promotional-rights declarations before creating a Loop license draft.");
  if (!declarationRow.territories?.includes("WORLDWIDE"))
    throw new Error("Loop TVOD requires the submitted rights scope to include WORLDWIDE territory.");
  if (!data.languages.every((language) => declarationRow.languages?.includes(language)))
    throw new Error("The Loop license language must be included in the submitted rights languages.");
  if (!declarationRow.media?.includes("TVOD"))
    throw new Error("Loop TVOD requires TVOD exploitation to be included in the submitted rights scope.");
  if (declarationRow.exclusivity !== "NON_EXCLUSIVE")
    throw new Error("Loop's non-exclusive TVOD draft cannot exceed an exclusive-only submission.");
  if (
    new Date(data.windowStart) < new Date(declarationRow.window_start) ||
    new Date(data.windowEnd) > new Date(declarationRow.window_end)
  )
    throw new Error("Loop license dates must remain within the submitted rights window.");

  // The title row lock serializes all grant creation for this title. Treat an
  // exact repeat as idempotent, but fail closed if any overlapping legacy draft
  // is incomplete or if more than one candidate exists.
  const conflictingGrants = await tx<{
    id: string;
    status: string;
    territories: string[];
    languages: string[];
    window_start: string | Date | null;
    window_end: string | Date | null;
    exclusivity: string;
    evidence: Array<{
      agreementReference?: string;
      ownershipReference?: string;
      commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number };
      sublicensing?: string;
      promotionalRights?: string;
    }>;
  }>`select id,status,territories,languages,window_start,window_end,exclusivity,evidence
    from bridge_rights_grants
    where title_id=${data.titleId}
      and grant_type='DISTRIBUTION'
      and status in ('DRAFT','VALID')
      and media @> '["CRAYONS_LOOP","TVOD"]'::jsonb
      and territories @> '["WORLDWIDE"]'::jsonb
      and exists (
        select 1
        from jsonb_array_elements_text(bridge_rights_grants.languages) as existing(language)
        where existing.language in (
          select jsonb_array_elements_text(${JSON.stringify(data.languages)}::jsonb)
        )
      )
      and (
        window_start is null or window_end is null
        or (window_start < ${data.windowEnd} and window_end > ${data.windowStart})
      )
    order by created_at desc
    for update`;
  if (conflictingGrants.length) {
    if (conflictingGrants.length !== 1)
      throw new Error(`Multiple overlapping Loop TVOD grants need manual reconciliation (${conflictingGrants.map((grant) => grant.id).join(", ")}).`);
    const existing = conflictingGrants[0]!;
    if (!existing.window_start || !existing.window_end)
      throw new Error(`An incomplete legacy Loop TVOD draft needs manual reconciliation (${existing.id}); dates are missing.`);
    const terms = existing.evidence?.find((item) =>
      Boolean(item.agreementReference || item.ownershipReference || item.commercialTerms),
    );
    const sameLanguages =
      [...(existing.languages ?? [])].sort().join("|") === [...data.languages].sort().join("|");
    const sameTerritories =
      [...(existing.territories ?? [])].sort().join("|") === [...data.territories].sort().join("|");
    const sameWindow =
      new Date(existing.window_start).getTime() === new Date(data.windowStart).getTime() &&
      new Date(existing.window_end).getTime() === new Date(data.windowEnd).getTime();
    const sameTerms =
      terms?.agreementReference === data.agreementReference &&
      terms?.ownershipReference === data.ownershipReference &&
      terms?.commercialTerms?.rightsOwnerSharePct === data.rightsOwnerSharePct &&
      terms?.commercialTerms?.distributorSharePct === data.distributorSharePct &&
      terms?.sublicensing === declaredTerms.sublicensing &&
      terms?.promotionalRights === declaredTerms.promotionalRights;
    if (
      existing.status === "DRAFT" && sameLanguages && sameTerritories && sameWindow &&
      existing.exclusivity === data.exclusivity && sameTerms
    ) {
      return { grantId: existing.id, reused: true };
    }
    throw new Error(`An overlapping Loop TVOD license already exists (${existing.id}). Update or resolve that exact draft before creating another.`);
  }

  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},${data.exclusivity},
      ${JSON.stringify([
        {
          agreementReference: data.agreementReference,
          ownershipReference: data.ownershipReference,
          sublicensing: declaredTerms.sublicensing,
          promotionalRights: declaredTerms.promotionalRights,
          commercialTerms: {
            rightsOwnerSharePct: data.rightsOwnerSharePct,
            distributorSharePct: data.distributorSharePct,
          },
        },
      ])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  await audit(tx, actor.userId, data.titleId, "license.loop_draft", { grantId: grant.id });
  return { grantId: grant.id };
}


const updateLoopLicenseWindowInput = z.object({
  titleId: z.string().min(8),
  grantId: z.string().uuid(),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
}).superRefine((value, ctx) => {
  if (new Date(value.windowEnd) <= new Date(value.windowStart)) {
    ctx.addIssue({ code: "custom", message: "License end must be after the start date." });
  }
});

export async function updateLoopLicenseWindow(
  tx: Sql,
  actor: Actor,
  input: z.infer<typeof updateLoopLicenseWindowInput>,
) {
  const data = updateLoopLicenseWindowInput.parse(input);
  if (!actor.emailVerified || actor.internalRole !== "super_admin")
    throw new Error("Verified Super Admin access required to update a Loop rights draft.");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  if (end <= new Date()) throw new Error("License window has expired.");

  // Lock the title first to serialize edits against new-draft creation.
  const [title] = await tx<{ id: string; status: string }>`select id,status from bridge_titles where id=${data.titleId} for update`;
  if (!title) throw new Error("Title not found.");

  const [grant] = await tx<{
    id: string;
    status: string;
    media: string[];
    territories: string[];
    languages: string[];
    window_start: string | Date | null;
    window_end: string | Date | null;
  }>`select id,status,media,territories,languages,window_start,window_end
    from bridge_rights_grants
    where id=${data.grantId} and title_id=${data.titleId}
    for update`;
  if (!grant || grant.status !== "DRAFT")
    throw new Error("Only the selected DRAFT grant for this title can be updated.");
  if (!grant.media?.includes("CRAYONS_LOOP") || !grant.media?.includes("TVOD"))
    throw new Error("The selected grant is not a Crayons Loop TVOD draft.");
  if (!grant.territories?.includes("WORLDWIDE") || !grant.languages?.length)
    throw new Error("The selected grant must have a recorded WORLDWIDE territory and language.");

  const [conflict] = await tx<{ id: string }>`select id from bridge_rights_grants
    where title_id=${data.titleId}
      and id <> ${data.grantId}
      and grant_type='DISTRIBUTION'
      and status in ('DRAFT','VALID')
      and media @> '["CRAYONS_LOOP","TVOD"]'::jsonb
      and territories @> '["WORLDWIDE"]'::jsonb
      and exists (
        select 1 from jsonb_array_elements_text(bridge_rights_grants.languages) as existing(language)
        where existing.language in (
          select jsonb_array_elements_text(${JSON.stringify(grant.languages)}::jsonb)
        )
      )
      and window_start < ${data.windowEnd}
      and window_end > ${data.windowStart}
    limit 1 for update`;
  if (conflict)
    throw new Error(`The updated dates overlap another active Loop TVOD grant (${conflict.id}).`);

  const [updated] = await tx<{ id: string; window_start: string | Date; window_end: string | Date }>`update bridge_rights_grants
    set window_start=${data.windowStart},window_end=${data.windowEnd}
    where id=${data.grantId} and title_id=${data.titleId} and status='DRAFT'
    returning id,window_start,window_end`;
  if (!updated) throw new Error("The selected draft changed before its dates could be saved.");
  await audit(tx, actor.userId, data.titleId, "license.loop_draft_window_updated", {
    grantId: updated.id,
    previousWindowStart: grant.window_start ? new Date(grant.window_start).toISOString() : null,
    previousWindowEnd: grant.window_end ? new Date(grant.window_end).toISOString() : null,
    windowStart: new Date(updated.window_start).toISOString(),
    windowEnd: new Date(updated.window_end).toISOString(),
  });
  return {
    grantId: updated.id,
    windowStart: new Date(updated.window_start).toISOString(),
    windowEnd: new Date(updated.window_end).toISOString(),
  };
}

export const updateLoopLicenseWindowAction = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateLoopLicenseWindowInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => updateLoopLicenseWindow(tx, actor, data));
  });

export const submitLoopLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(loopLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => saveLoopLicense(tx, actor, data));
  });

const reviewInput = z.object({
  titleId: z.string().min(8),
  stage: z.enum(["QC", "LEGAL"]),
  decision: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().min(8).max(2000),
  grantId: z.string().uuid().optional(),
});

export async function reviewWorkflow(tx: Sql, actor: Actor, data: z.infer<typeof reviewInput>) {
  data = reviewInput.parse(data);
  assertPermission(actor, data.stage === "QC" ? "title.qc_review" : "title.rights_review");
  if (data.stage === "LEGAL" && actor.internalRole !== "super_admin") throw new Error("Verified Super Admin access required to approve a rights grant.");
  const [title] = await tx<{
    status: string;
    master_key: string | null;
    poster_key: string | null;
    language: string;
    master_language: string | null;
  }>`select status,master_key,poster_key,language,master_language from bridge_titles where id=${data.titleId} for update`;
  if (!title) throw new Error("Not found");
  const expected = data.stage === "QC" ? "QC_REVIEW" : "RIGHTS_REVIEW";
  if (title.status !== expected) throw new Error(`Title must be in ${expected}`);
  if (data.stage === "QC") {
    const assets = await tx<{
      id: string;
      kind: string;
      s3_key: string;
      sha256: string | null;
      checksum_sha256: string | null;
    }>`select id,kind,s3_key,
      to_jsonb(bridge_assets)->>'sha256' as sha256,
      to_jsonb(bridge_assets)->>'checksum_sha256' as checksum_sha256
      from bridge_assets where title_id=${data.titleId} and byte_size>0`;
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
      window_start: string | Date | null;
      window_end: string | Date | null;
      created_by: string;
      territories: string[];
      languages: string[];
      media: string[];
      exclusivity: string;
      evidence: Array<{
        agreementReference?: string;
        ownershipReference?: string;
        commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number };
      }>;
    }>`select status,window_start,window_end,created_by,territories,languages,media,exclusivity,evidence
      from bridge_rights_grants where id=${data.grantId} and title_id=${data.titleId} for update`;
    if (!grant || grant.status !== "DRAFT") throw new Error("License draft is unavailable");
    if (data.decision === "APPROVE") {
      const masterLanguage = title.master_language?.trim();
      if (!masterLanguage)
        throw new Error("Master-language identity is not recorded. Verify the exact master version before approving rights.");
      if (!grant.languages?.includes(masterLanguage))
        throw new Error(`Rights grant language does not match the recorded master language (${masterLanguage}). Verify the master/version identity before approval.`);
    }
    if (grant.created_by === actor.userId && actor.internalRole !== "super_admin")
      throw new Error("Only the verified Super Admin may approve their own license draft");
    if (data.decision === "APPROVE") {
      const blockers = loopLicenseReviewBlockers(grant);
      if (blockers.length)
        throw new Error(`License evidence incomplete: ${blockers.join(" ")}`);
      const documents = await tx<{ id: string; evidence_type: string; upload_status: string; review_status: string }>`
        select id,evidence_type,upload_status,review_status
        from bridge_title_legal_evidence
        where title_id=${data.titleId} and rights_grant_id=${data.grantId}
        order by created_at
        for update
      `;
      const documentBlockers = titleLegalEvidenceBlockers(documents);
      if (documentBlockers.length)
        throw new Error(`Private legal documents incomplete: ${documentBlockers.join(" ")}`);
      const [submission] = await tx<{
        authority_type: string;
        authorization_evidence_type: string;
        authorization_confirmed: boolean;
      }>`select authority_type,authorization_evidence_type,authorization_confirmed
        from bridge_title_submission_intake where title_id=${data.titleId} limit 1`;
      if (!submission?.authority_type || submission.authorization_confirmed !== true)
        throw new Error("Verified authority declaration is required before Legal approval.");
      if (!documents.some((document) =>
        document.evidence_type === submission.authorization_evidence_type &&
        document.upload_status === "VERIFIED" &&
        document.review_status === "ACCEPTED"
      ))
        throw new Error("The declared authorization evidence type must be verified and Legal-accepted for this rights grant.");
      const acceptedEvidenceIds = documents
        .filter((document) => document.upload_status === "VERIFIED" && document.review_status === "ACCEPTED")
        .map((document) => document.id);
      await tx`insert into bridge_legal_cases(title_id,status,evidence,reviewed_by,reviewed_at)
        values (${data.titleId},'APPROVED',
        ${JSON.stringify([{ grantId: data.grantId, note: data.note, acceptedEvidenceIds }])}::jsonb,${actor.userId},now())`;
    } else {
      await tx`insert into bridge_legal_cases(title_id,status,evidence,reviewed_by,reviewed_at)
        values (${data.titleId},'REJECTED',
        ${JSON.stringify([{ grantId: data.grantId, note: data.note }])}::jsonb,${actor.userId},now())`;
    }
    await tx`update bridge_rights_grants set status=${data.decision === "APPROVE" ? "VALID" : "REVOKED"} where id=${data.grantId}`;
    if (data.decision === "APPROVE") await assertLicensingReady(data.titleId, data.grantId, tx);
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
    const canReadRights = actor.internalRole === "super_admin" || actor.internalRole === "legal_reviewer" || (!actor.internalRole && (actor.accountType === "independent_creator" || actor.accountType === "studio"));
    const grants = canReadRights ? await sql<{
      id: string;
      status: string;
      territories: string[];
      languages: string[];
      media: string[];
      window_start: string | Date;
      window_end: string | Date;
      exclusivity: string;
      evidence: Array<{
        agreementReference?: string;
        ownershipReference?: string;
        authorityType?: string;
        sublicensing?: "ALLOWED" | "PROHIBITED" | "NEGOTIABLE";
        promotionalRights?: "INCLUDED" | "LIMITED" | "EXCLUDED";
        commercialTerms?: { rightsOwnerSharePct: number; distributorSharePct: number };
      }>;
    }>`select id,status,territories,languages,media,window_start,window_end,exclusivity,evidence from bridge_rights_grants where title_id=${data.titleId} order by created_at desc` : [];
    const qc = await sql<{
      status: string;
      reviewed_at: string | Date;
      reviewer_findings: Array<{
        note: string;
        masterKey: string | null;
        posterKey: string | null;
      }>;
    }>`select status,reviewed_at,reviewer_findings from bridge_qc_cases where title_id=${data.titleId} order by created_at desc limit 1`;
    const legal = canReadRights ? await sql<{
      status: string;
      reviewed_at: string | Date;
    }>`select status,reviewed_at from bridge_legal_cases where title_id=${data.titleId} order by created_at desc limit 1` : [];
    return {
      grants: grants.map((g) => ({
        ...g,
        window_start: g.window_start ? new Date(g.window_start).toISOString() : "",
        window_end: g.window_end ? new Date(g.window_end).toISOString() : "",
      })),
      qc: qc[0] ? { ...qc[0], reviewed_at: new Date(qc[0].reviewed_at).toISOString() } : null,
      qcRecordState: qc[0] ? "RECORDED" as const : "NOT_RECORDED" as const,
      legal: legal[0]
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
    if (!title || !canOperateOnTitle(actor, title, "title.read_own", "finance.read"))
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
