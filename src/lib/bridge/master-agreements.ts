import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor, type BridgeActor } from "./session";
import { assertPermission, canReadTitle, canReadLegalReviewData } from "./rbac";
import { loadTitle } from "./titles";

const agreementInput = z.object({
  ownerUserId: z.string().min(3).max(200),
  ownerOrganizationId: z.string().min(3).max(200).nullable().optional(),
  agreementReference: z.string().trim().min(4).max(200),
  agreementVersion: z.string().trim().min(1).max(80),
  executedDocumentId: z.string().trim().min(8).max(200),
  executedDocumentReference: z.string().trim().min(4).max(500),
  signedAt: z.string().datetime(),
  effectiveAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable().optional(),
});

const scheduleInput = z.object({
  masterAgreementId: z.string().uuid(),
  titleId: z.string().min(8),
  scheduleReference: z.string().trim().min(1).max(100),
  scheduleVersion: z.string().trim().min(1).max(80),
  executedDocumentId: z.string().trim().min(8).max(200),
  executedDocumentReference: z.string().trim().min(4).max(500),
  ownershipEvidenceDocumentId: z.string().trim().min(8).max(200),
  rightsScope: z.array(z.string().trim().min(2).max(80)).min(1).max(30),
  territories: z.array(z.string().trim().min(2).max(32)).min(1).max(50),
  languages: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
  media: z.array(z.string().trim().min(2).max(40)).min(1).max(30),
  exclusivity: z.literal("NON_EXCLUSIVE"),
  rightsHolderSharePct: z.number().int().min(1).max(99),
  loopSharePct: z.number().int().min(1).max(99),
  effectiveAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
});

async function writeAudit(tx: Sql, actorId: string, entityId: string, action: string, metadata: object) {
  await tx`insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values (${actorId},${action},'bridge_master_agreement',${entityId},${JSON.stringify(metadata)})`;
}

function toIso(value: string | Date) { return value instanceof Date ? value.toISOString() : new Date(value).toISOString(); }

function requireSuperAdmin(actor: BridgeActor) {
  if (actor.internalRole !== "super_admin") throw new Error("Forbidden: Super Admin only");
}

export function assertIndependentAgreementReviewer(agreement: { created_by: string }, actor: BridgeActor) {
  if (agreement.created_by === actor.userId)
    throw new Error("The agreement author cannot perform its independent Legal review");
}

export const registerBridgeMasterAgreement = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(agreementInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const signedAt = new Date(data.signedAt);
    const effectiveAt = new Date(data.effectiveAt);
    const expiresAt = data.expiresAt ? new Date(data.expiresAt) : null;
    if (signedAt > new Date() || (expiresAt && expiresAt <= effectiveAt))
      throw new Error("Master agreement dates are invalid");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [document] = await tx<{ id: string }>`select id from bridge_creator_documents
        where id=${data.executedDocumentId} and owner_user_id=${data.ownerUserId}
          and owner_organization_id is not distinct from ${data.ownerOrganizationId ?? null}
          and document_type in ('DISTRIBUTION_AGREEMENT','FINISHED_FILM_AGREEMENT')
          and status='VERIFIED' and verified_at is not null and revoked_at is null
        for update`;
      if (!document) throw new Error("Master Agreement must be a verified private Creator/Studio document owned by the named rights holder");
      const [row] = await tx<{ id: string }>`insert into bridge_master_agreements(
        owner_user_id,owner_organization_id,agreement_reference,agreement_version,
        executed_document_id,executed_document_reference,signed_at,effective_at,expires_at,status,created_by
      ) values (
        ${data.ownerUserId},${data.ownerOrganizationId ?? null},${data.agreementReference},${data.agreementVersion},
        ${data.executedDocumentId},${data.executedDocumentReference},${data.signedAt},${data.effectiveAt},${data.expiresAt ?? null},
        'PENDING_LEGAL_REVIEW',${actor.userId}
      ) returning id`;
      await writeAudit(tx, actor.userId, row.id, "master_agreement.registered_for_legal_review", {
        agreementReference: data.agreementReference,
        agreementVersion: data.agreementVersion,
        executedDocumentId: data.executedDocumentId,
        ownerUserId: data.ownerUserId,
      });
      return { id: row.id, status: "PENDING_LEGAL_REVIEW" as const };
    });
  });

const reviewAgreementInput = z.object({
  masterAgreementId: z.string().uuid(),
  decision: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().min(8).max(2000),
});

export const reviewBridgeMasterAgreement = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reviewAgreementInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.rights_review");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [agreement] = await tx<{ id: string; status: string; created_by: string; effective_at: string | Date; expires_at: string | Date | null }>`
        select id,status,created_by,effective_at,expires_at
        from bridge_master_agreements where id=${data.masterAgreementId} for update`;
      if (!agreement || agreement.status !== "PENDING_LEGAL_REVIEW")
        throw new Error("Master agreement is not awaiting Legal review");
      assertIndependentAgreementReviewer(agreement, actor);
      if (data.decision === "APPROVE") {
        if (agreement.expires_at && new Date(String(agreement.expires_at)) <= new Date())
          throw new Error("Master agreement has expired");
        const [evidence] = await tx<{ id: string }>`select d.id from bridge_master_agreements a
          join bridge_creator_documents d on d.id=a.executed_document_id
          where a.id=${agreement.id} and d.owner_user_id=a.owner_user_id
            and d.owner_organization_id is not distinct from a.owner_organization_id
            and d.document_type in ('DISTRIBUTION_AGREEMENT','FINISHED_FILM_AGREEMENT')
            and d.status='VERIFIED' and d.revoked_at is null for update of d`;
        if (!evidence) throw new Error("Executed Master Agreement evidence is no longer verified or owner-matched");
      }
      const next = data.decision === "APPROVE" ? "EXECUTED" : "REJECTED";
      await tx`update bridge_master_agreements
        set status=${next},legal_reviewed_by=${actor.userId},legal_reviewed_at=now(),
            legal_review_note=${data.note},updated_at=now()
        where id=${agreement.id}`;
      await writeAudit(tx, actor.userId, agreement.id, `master_agreement.legal_${data.decision.toLowerCase()}`, { note: data.note });
      return { status: next };
    });
  });

export const createBridgeTitleAgreementSchedule = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(scheduleInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    if (Math.abs(data.rightsHolderSharePct + data.loopSharePct - 100) > 0.001)
      throw new Error("Title schedule revenue shares must total 100%");
    if (new Date(data.expiresAt) <= new Date(data.effectiveAt) || new Date(data.expiresAt) <= new Date())
      throw new Error("Title schedule must have a future, valid rights window");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [agreement] = await tx<{
        id: string; owner_user_id: string; owner_organization_id: string | null;
        status: string; effective_at: string | Date; expires_at: string | Date | null;
      }>`select id,owner_user_id,owner_organization_id,status,effective_at,expires_at
        from bridge_master_agreements where id=${data.masterAgreementId} for update`;
      if (!agreement || agreement.status !== "EXECUTED")
        throw new Error("An independently Legal-approved executed Master Agreement is required");
      const [title] = await tx<{
        owner_user_id: string; owner_organization_id: string | null; submission_type: string | null; status: string;
      }>`select owner_user_id,owner_organization_id,submission_type,status
        from bridge_titles where id=${data.titleId} for update`;
      if (!title || title.submission_type !== "finished_film" || title.status !== "RIGHTS_REVIEW")
        throw new Error("Title schedules require a canonical finished-film record in RIGHTS_REVIEW after QC");
      if (title.owner_user_id !== agreement.owner_user_id ||
          (agreement.owner_organization_id && title.owner_organization_id !== agreement.owner_organization_id))
        throw new Error("Master Agreement owner does not match the title's verified owner relationship");
      const start = new Date(data.effectiveAt);
      const end = new Date(data.expiresAt);
      if (start < new Date(String(agreement.effective_at)) ||
          (agreement.expires_at && end > new Date(agreement.expires_at)))
        throw new Error("Title schedule dates must fall within the Master Agreement term");
      if (!data.media.includes("TVOD") || !data.media.includes("CRAYONS_LOOP"))
        throw new Error("Loop TVOD schedule must explicitly include TVOD and CRAYONS_LOOP media");
      const evidenceRows = await tx<{ id: string; document_type: string }>`select id::text,document_type
        from bridge_legal_evidence_documents
        where id::text in (${data.executedDocumentId},${data.ownershipEvidenceDocumentId})
          and title_id=${data.titleId} and status='UPLOAD_VERIFIED' and verified_at is not null
          and ((id::text=${data.executedDocumentId} and document_type='DISTRIBUTION_AGREEMENT')
            or (id::text=${data.ownershipEvidenceDocumentId} and document_type in ('OWNERSHIP_AGREEMENT','CHAIN_OF_TITLE','AUTHORIZATION_LETTER')))
        for update`;
      if (evidenceRows.length !== 2 || data.executedDocumentId === data.ownershipEvidenceDocumentId)
        throw new Error("The title needs separate verified executed-schedule and ownership/authority documents in the private Legal Evidence Vault");
      const [row] = await tx<{ id: string }>`insert into bridge_master_agreement_schedules(
        master_agreement_id,title_id,owner_user_id,owner_organization_id,schedule_reference,schedule_version,
        executed_document_id,executed_document_reference,ownership_evidence_document_id,rights_scope,territories,languages,media,exclusivity,
        rights_holder_share_percent,loop_share_percent,effective_at,expires_at,status,created_by
      ) values (
        ${data.masterAgreementId},${data.titleId},${title.owner_user_id},${title.owner_organization_id},
        ${data.scheduleReference},${data.scheduleVersion},${data.executedDocumentId},${data.executedDocumentReference},
        ${data.ownershipEvidenceDocumentId},${JSON.stringify(data.rightsScope)}::jsonb,${JSON.stringify(data.territories)}::jsonb,
        ${JSON.stringify(data.languages)}::jsonb,${JSON.stringify(data.media)}::jsonb,${data.exclusivity},
        ${data.rightsHolderSharePct},${data.loopSharePct},${data.effectiveAt},${data.expiresAt},
        'PENDING_OWNER_ACCEPTANCE',${actor.userId}
      ) returning id`;
      await writeAudit(tx, actor.userId, row.id, "master_agreement.title_schedule_created", {
        titleId: data.titleId, masterAgreementId: data.masterAgreementId,
        scheduleReference: data.scheduleReference, scheduleVersion: data.scheduleVersion,
      });
      return { id: row.id, status: "PENDING_OWNER_ACCEPTANCE" as const };
    });
  });

export const listOwnTitleAgreementSchedules = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["studio", "independent_creator"].includes(actor.accountType))
      throw new Error("Forbidden");
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title) || title.ownerUserId !== actor.userId)
      throw new Error("Not found");
    const sql = await getSql();
    const rows = await sql<{
      id: string; master_agreement_id: string; agreement_reference: string; agreement_version: string;
      schedule_reference: string; schedule_version: string; rights_scope: string[]; territories: string[];
      languages: string[]; media: string[]; exclusivity: string; rights_holder_share_percent: number;
      loop_share_percent: number; effective_at: string | Date; expires_at: string | Date; status: string;
    }>`select s.id,s.master_agreement_id,m.agreement_reference,m.agreement_version,
        s.schedule_reference,s.schedule_version,s.rights_scope,s.territories,s.languages,s.media,s.exclusivity,
        s.rights_holder_share_percent,s.loop_share_percent,s.effective_at,s.expires_at,s.status
      from bridge_master_agreement_schedules s
      join bridge_master_agreements m on m.id=s.master_agreement_id
      where s.title_id=${data.titleId} and s.owner_user_id=${actor.userId}
        and m.status='EXECUTED'
        and s.status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED')
        and exists (
          select 1 from bridge_creator_documents md
          where md.id=m.executed_document_id and md.owner_user_id=m.owner_user_id
            and md.owner_organization_id is not distinct from m.owner_organization_id
            and md.status='VERIFIED' and md.verified_at is not null and md.revoked_at is null
        )
        and exists (
          select 1 from bridge_legal_evidence_documents sd
          where sd.id::text=s.executed_document_id and sd.title_id=s.title_id
            and sd.document_type='DISTRIBUTION_AGREEMENT' and sd.status='UPLOAD_VERIFIED' and sd.verified_at is not null
        )
        and exists (
          select 1 from bridge_legal_evidence_documents od
          where od.id::text=s.ownership_evidence_document_id and od.title_id=s.title_id
            and od.document_type in ('OWNERSHIP_AGREEMENT','CHAIN_OF_TITLE','AUTHORIZATION_LETTER')
            and od.status='UPLOAD_VERIFIED' and od.verified_at is not null
        )
      order by s.created_at desc limit 20`;
    return { schedules: rows.map((row) => ({
      ...row,
      effective_at: row.effective_at instanceof Date ? row.effective_at.toISOString() : toIso(row.effective_at),
      expires_at: row.expires_at instanceof Date ? row.expires_at.toISOString() : toIso(row.expires_at),
    })) };
  });


export const listBridgeMasterAgreements = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!canReadLegalReviewData(actor)) throw new Error("Forbidden");
    const sql = await getSql();
    const agreements = await sql<{
      id: string; owner_user_id: string; owner_organization_id: string | null;
      agreement_reference: string; agreement_version: string; executed_document_id: string;
      executed_document_reference: string; signed_at: string | Date; effective_at: string | Date;
      expires_at: string | Date | null; status: string; created_by: string;
      legal_reviewed_by: string | null; legal_reviewed_at: string | Date | null; legal_review_note: string | null;
    }>`select id,owner_user_id,owner_organization_id,agreement_reference,agreement_version,
      executed_document_id,executed_document_reference,signed_at,effective_at,expires_at,status,created_by,
      legal_reviewed_by,legal_reviewed_at,legal_review_note
      from bridge_master_agreements order by created_at desc limit 100`;
    const schedules = await sql<{
      id: string; master_agreement_id: string; title_id: string; owner_user_id: string;
      schedule_reference: string; schedule_version: string; executed_document_id: string;
      executed_document_reference: string; ownership_evidence_document_id: string; rights_scope: string[]; territories: string[];
      languages: string[]; media: string[]; exclusivity: string; rights_holder_share_percent: number;
      loop_share_percent: number; effective_at: string | Date; expires_at: string | Date;
      status: string; owner_accepted_at: string | Date | null; legal_reviewed_at: string | Date | null;
    }>`select id,master_agreement_id,title_id,owner_user_id,schedule_reference,schedule_version,
      executed_document_id,executed_document_reference,ownership_evidence_document_id,rights_scope,territories,languages,media,exclusivity,
      rights_holder_share_percent,loop_share_percent,effective_at,expires_at,status,owner_accepted_at,legal_reviewed_at
      from bridge_master_agreement_schedules order by created_at desc limit 250`;
    return {
      agreements: agreements.map((row) => ({
        ...row,
        signed_at: toIso(row.signed_at),
        effective_at: new Date(row.effective_at).toISOString(),
        expires_at: row.expires_at ? new Date(row.expires_at).toISOString() : null,
        legal_reviewed_at: row.legal_reviewed_at ? toIso(row.legal_reviewed_at) : null,
      })),
      schedules: schedules.map((row) => ({
        ...row,
        effective_at: new Date(row.effective_at).toISOString(),
        expires_at: new Date(row.expires_at).toISOString(),
        owner_accepted_at: row.owner_accepted_at ? toIso(row.owner_accepted_at) : null,
        legal_reviewed_at: row.legal_reviewed_at ? new Date(row.legal_reviewed_at).toISOString() : null,
      })),
    };
  });
