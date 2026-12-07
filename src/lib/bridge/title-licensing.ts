import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle, canOperateOnTitle, canReadLegalReviewData, canReadQcReviewData, type Actor } from "./rbac";
import { hasVerifiedMasterAndArtwork } from "./asset-roles";
import { loadTitle } from "./titles";
import { loopLicenseInput } from "./workflow-policy";

const DEFAULT_DIGITAL_LICENSE = {
  scope: "DIGITAL_DISTRIBUTION",
  exclusivity: "NON_EXCLUSIVE",
  exploitationModel: "TVOD",
} as const;

async function audit(tx: Sql, user: string, title: string, action: string, metadata: object) {
  await tx`insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values (${user},${action},'bridge_title',${title},${JSON.stringify(metadata)})`;
}

async function notifyTitleOwner(
  tx: Sql,
  opts: { titleId: string; eventKey: string; category: string; title: string; message: string; targetPath: string },
) {
  const [owner] = await tx<{ owner_user_id: string }>`select owner_user_id from bridge_titles where id=${opts.titleId}`;
  if (!owner?.owner_user_id) throw new Error("Title owner is missing; notification cannot be delivered");
  await tx`insert into bridge_notifications(
    event_key, recipient_user_id, category, title, message, target_path, source_type, source_id
  ) values (
    ${opts.eventKey}, ${owner.owner_user_id}, ${opts.category}, ${opts.title},
    ${opts.message}, ${opts.targetPath}, 'bridge_title', ${opts.titleId}
  ) on conflict (event_key) do nothing`;
}

// Business drafts are immutable. Approval/rejection is a separate reviewer action.
export async function saveLoopLicense(
  tx: Sql,
  actor: Actor,
  data: z.infer<typeof loopLicenseInput>,
) {
  data = loopLicenseInput.parse(data);
  assertPermission(actor, "title.license");
  const [title] = await tx<{
    owner_user_id: string;
    owner_account_type: string;
    owner_organization_id: string | null;
    status: string;
    submission_type: string | null;
  }>`select owner_user_id,owner_account_type,owner_organization_id,status,submission_type from bridge_titles where id=${data.titleId} for update`;
  if (
    !title ||
    !canOperateOnTitle(
      actor,
      { ownerUserId: title.owner_user_id, ownerAccountType: title.owner_account_type as "independent_creator" | "studio" | "buyer" | "investor", ownerOrganizationId: title.owner_organization_id },
      "title.update_own",
      "title.license",
    )
  ) throw new Error("Forbidden");
  if (title.submission_type !== "finished_film" || title.status !== "RIGHTS_REVIEW")
    throw new Error("TVOD licensing requires a canonical finished film in RIGHTS_REVIEW after QC");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (data.rightsOwnerSharePct + data.distributorSharePct !== 100)
    throw new Error("Rights-holder and Loop shares must total 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [schedule] = await tx<{
    id: string; master_agreement_id: string; owner_user_id: string; owner_organization_id: string | null; executed_document_id: string; ownership_evidence_document_id: string;
    schedule_reference: string; schedule_version: string; rights_scope: string[]; territories: string[];
    languages: string[]; media: string[]; exclusivity: string; rights_holder_share_percent: number;
    loop_share_percent: number; effective_at: string | Date; expires_at: string | Date; status: string;
    agreement_reference: string; master_agreement_version: string; master_status: string;
    master_owner_user_id: string; master_owner_organization_id: string | null;
  }>`select s.id,s.master_agreement_id,s.owner_user_id,s.owner_organization_id,s.schedule_reference,s.schedule_version,
      s.rights_scope,s.territories,s.languages,s.media,s.exclusivity,s.rights_holder_share_percent,s.loop_share_percent,s.executed_document_id,s.ownership_evidence_document_id,
      s.effective_at,s.expires_at,s.status,m.agreement_reference,m.agreement_version as master_agreement_version,
      m.status as master_status,m.owner_user_id as master_owner_user_id,m.owner_organization_id as master_owner_organization_id
    from bridge_master_agreement_schedules s
    join bridge_master_agreements m on m.id=s.master_agreement_id
    where s.id=${data.agreementScheduleId} and s.title_id=${data.titleId}
    for update of s,m`;
  if (!schedule || schedule.status !== "PENDING_OWNER_ACCEPTANCE" || schedule.master_status !== "EXECUTED")
    throw new Error("An executed Master Agreement and pending title-specific schedule are required");
  if (schedule.owner_user_id !== title.owner_user_id || schedule.master_owner_user_id !== title.owner_user_id ||
      (schedule.owner_organization_id && schedule.owner_organization_id !== title.owner_organization_id) ||
      (schedule.master_owner_organization_id && schedule.master_owner_organization_id !== title.owner_organization_id))
    throw new Error("The agreement schedule does not match this title's verified owner");
  const scheduleAgreementReference = `${schedule.agreement_reference} / ${schedule.schedule_reference} v${schedule.schedule_version}`;
  const sameList = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  if (data.agreementReference.trim() !== scheduleAgreementReference ||
      !schedule.rights_scope.includes("DIGITAL_DISTRIBUTION") ||
      !schedule.media.includes("TVOD") || !schedule.media.includes("CRAYONS_LOOP") ||
      schedule.exclusivity !== data.exclusivity ||
      Number(schedule.rights_holder_share_percent) !== data.rightsOwnerSharePct ||
      Number(schedule.loop_share_percent) !== data.distributorSharePct ||
      new Date(String(schedule.effective_at)).getTime() !== new Date(data.windowStart).getTime() ||
      new Date(String(schedule.expires_at)).getTime() !== new Date(data.windowEnd).getTime() ||
      !sameList(schedule.territories, data.territories) || !sameList(schedule.languages, data.languages))
    throw new Error("Proposal terms must exactly match the executed title-specific schedule");
  const agreementVersion = scheduleAgreementReference;
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(schedule.territories)}::jsonb,${JSON.stringify(schedule.languages)}::jsonb,
      ${JSON.stringify(schedule.media)}::jsonb,${schedule.effective_at},${schedule.expires_at},${schedule.exclusivity},
      ${JSON.stringify([{
        masterAgreementId: schedule.master_agreement_id,
        agreementReference: scheduleAgreementReference,
        masterAgreementReference: schedule.agreement_reference,
        masterAgreementVersion: schedule.master_agreement_version,
        masterAgreementStatus: schedule.master_status,
        scheduleId: schedule.id,
        scheduleReference: schedule.schedule_reference,
        scheduleVersion: schedule.schedule_version,
        executedScheduleDocumentId: schedule.executed_document_id,
        ownershipEvidenceDocumentId: schedule.ownership_evidence_document_id,
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: schedule.rights_holder_share_percent, distributorSharePct: schedule.loop_share_percent, exploitationModel: "TVOD", agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,master_agreement_id,agreement_schedule_id,created_by
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION',${schedule.exclusivity},${schedule.rights_holder_share_percent},${termYears},
    ${schedule.effective_at},${schedule.expires_at},${agreementVersion},${schedule.master_agreement_id},${schedule.id},${actor.userId}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a non-exclusive digital TVOD licence proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the executed agreement and its Net Receipts definition. Review the title, territory, language, term and commercial terms. Bridge approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, masterAgreementId: schedule.master_agreement_id, scheduleId: schedule.id, template: DEFAULT_DIGITAL_LICENSE,
    ownerAcceptanceRequired: true,
  });
  return { grantId: grant.id, licenseId: license.id, status: "PENDING_OWNER_ACCEPTANCE" as const };
}

export const submitLoopLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(loopLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => saveLoopLicense(tx, actor, data));
  });

const acceptLicenseInput = z.object({
  licenseId: z.string().uuid(),
  agreementVersion: z.string().trim().min(8).max(500),
});

export async function acceptDigitalLicense(tx: Sql, actor: Actor, data: z.infer<typeof acceptLicenseInput>) {
  data = acceptLicenseInput.parse(data);
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string; master_agreement_id: string | null; agreement_schedule_id: string | null;
  }>`select id,title_id,owner_user_id,status,agreement_version,master_agreement_id,agreement_schedule_id from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{
    revenue_share_percent: number; scope: string; exclusivity: string;
    evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>;
    schedule_status: string; master_status: string; schedule_owner_user_id: string;
    schedule_owner_organization_id: string | null; master_owner_user_id: string; master_owner_organization_id: string | null;
    current_title_owner_user_id: string; current_title_owner_organization_id: string | null; current_title_status: string;
    schedule_rights_holder_share_percent: number; schedule_loop_share_percent: number;
    master_doc_verified: boolean; schedule_doc_verified: boolean; ownership_doc_verified: boolean;
  }>`select l.revenue_share_percent,l.scope,l.exclusivity,g.evidence,s.status as schedule_status,
      m.status as master_status,s.owner_user_id as schedule_owner_user_id,s.owner_organization_id as schedule_owner_organization_id,
      m.owner_user_id as master_owner_user_id,m.owner_organization_id as master_owner_organization_id,
      t.owner_user_id as current_title_owner_user_id,t.owner_organization_id as current_title_owner_organization_id,t.status as current_title_status,
      s.rights_holder_share_percent as schedule_rights_holder_share_percent,s.loop_share_percent as schedule_loop_share_percent,
      exists (select 1 from bridge_creator_documents md where md.id=m.executed_document_id and md.owner_user_id=m.owner_user_id and md.owner_organization_id is not distinct from m.owner_organization_id and md.status='VERIFIED' and md.verified_at is not null and md.revoked_at is null) as master_doc_verified,
      exists (select 1 from bridge_legal_evidence_documents sd where sd.id::text=s.executed_document_id and sd.title_id=s.title_id and sd.document_type='DISTRIBUTION_AGREEMENT' and sd.status='UPLOAD_VERIFIED' and sd.verified_at is not null) as schedule_doc_verified,
      exists (select 1 from bridge_legal_evidence_documents od where od.id::text=s.ownership_evidence_document_id and od.title_id=s.title_id and od.document_type in ('OWNERSHIP_AGREEMENT','CHAIN_OF_TITLE','AUTHORIZATION_LETTER') and od.status='UPLOAD_VERIFIED' and od.verified_at is not null) as ownership_doc_verified
    from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
    join bridge_titles t on t.id=l.title_id
    join bridge_master_agreement_schedules s on s.id=l.agreement_schedule_id
    join bridge_master_agreements m on m.id=l.master_agreement_id
    where l.id=${lic.id} and s.id=${lic.agreement_schedule_id} and m.id=${lic.master_agreement_id}
    for update of l,t,s,m`;
  const terms = snapshot?.evidence?.[0]?.commercialTerms;
  if (snapshot?.master_status !== "EXECUTED" || snapshot?.schedule_status !== "PENDING_OWNER_ACCEPTANCE" ||
      snapshot?.schedule_owner_user_id !== actor.userId ||
      snapshot?.current_title_owner_user_id !== actor.userId || snapshot?.current_title_status !== "RIGHTS_REVIEW" ||
      snapshot?.master_owner_user_id !== actor.userId ||
      snapshot?.schedule_owner_organization_id !== snapshot?.current_title_owner_organization_id ||
      snapshot?.master_owner_organization_id !== snapshot?.current_title_owner_organization_id ||
      !snapshot?.master_doc_verified || !snapshot?.schedule_doc_verified || !snapshot?.ownership_doc_verified ||
      snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isInteger(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isInteger(terms?.distributorSharePct) ||
      Number(terms?.rightsOwnerSharePct) < 1 || Number(terms?.rightsOwnerSharePct) > 99 ||
      Number(terms?.distributorSharePct) < 1 || Number(terms?.distributorSharePct) > 99 ||
      Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct) !== 100 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version ||
      Number(snapshot?.schedule_rights_holder_share_percent) !== Number(snapshot?.revenue_share_percent) ||
      Number(snapshot?.schedule_loop_share_percent) !== Number(terms?.distributorSharePct))
    throw new Error("Owner acceptance requires the exact immutable title-specific TVOD agreement snapshot");
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
  await tx`update bridge_master_agreement_schedules set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.agreement_schedule_id} and status='PENDING_OWNER_ACCEPTANCE'`;
  await notifyTitleOwner(tx, {
    titleId: lic.title_id,
    eventKey: `title-license:${lic.id}:owner-accepted`,
    category: "LICENSING",
    title: "Licence acceptance recorded",
    message: "Your acceptance has been recorded. Bridge will complete its independent rights and publication review.",
    targetPath: `/title/${lic.title_id}?tab=licensing`,
  });
  await audit(tx, actor.userId, lic.title_id, "license.owner_accepted", { licenseId: lic.id, agreementVersion: lic.agreement_version });
  return { status: "OWNER_ACCEPTED" as const };
}

export const acceptBridgeDigitalLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(acceptLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.emailVerified || actor.internalRole) throw new Error("Only the verified title owner may accept this licence");
    return (await getSql()).transaction((tx) => acceptDigitalLicense(tx, actor, data));
  });

const approveLicenseInput = z.object({
  licenseId: z.string().uuid(),
  note: z.string().trim().min(8).max(2000),
});

export async function approveDigitalLicense(tx: Sql, actor: Actor, data: z.infer<typeof approveLicenseInput>) {
  data = approveLicenseInput.parse(data);
  assertPermission(actor, "title.rights_review");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string; revenue_share_percent: number;
    master_agreement_id: string; agreement_schedule_id: string; status: string; effective_at: string;
    expires_at: string; created_by: string; agreement_version: string; title_status: string;
    schedule_status: string; master_status: string; schedule_owner_user_id: string;
    master_document_id: string; schedule_document_id: string; ownership_evidence_document_id: string;
    master_owner_user_id: string; master_owner_organization_id: string | null;
    schedule_owner_organization_id: string | null; current_title_owner_user_id: string; current_title_owner_organization_id: string | null;
    schedule_rights_holder_share_percent: number; schedule_loop_share_percent: number;
    schedule_effective_at: string | Date; schedule_expires_at: string | Date;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.revenue_share_percent,l.master_agreement_id,l.agreement_schedule_id,
      l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,t.status as title_status,
      s.status as schedule_status,m.status as master_status,s.owner_user_id as schedule_owner_user_id,
      s.owner_organization_id as schedule_owner_organization_id,t.owner_user_id as current_title_owner_user_id,
      t.owner_organization_id as current_title_owner_organization_id,m.executed_document_id as master_document_id,s.executed_document_id as schedule_document_id,
      s.ownership_evidence_document_id,s.rights_holder_share_percent as schedule_rights_holder_share_percent,
      s.loop_share_percent as schedule_loop_share_percent,s.effective_at as schedule_effective_at,
      s.expires_at as schedule_expires_at,m.owner_user_id as master_owner_user_id,
      m.owner_organization_id as master_owner_organization_id
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    join bridge_master_agreement_schedules s on s.id=l.agreement_schedule_id
    join bridge_master_agreements m on m.id=l.master_agreement_id
    where l.id=${data.licenseId} for update of l,t,s,m`;
  if (!lic || lic.status !== "OWNER_ACCEPTED" || lic.schedule_status !== "OWNER_ACCEPTED" ||
      lic.master_status !== "EXECUTED" || lic.schedule_owner_user_id !== lic.owner_user_id)
    throw new Error("Owner-accepted title schedule under an executed Master Agreement is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must be in RIGHTS_REVIEW until independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (lic.master_owner_user_id !== lic.owner_user_id ||
      lic.schedule_owner_user_id !== lic.owner_user_id || lic.current_title_owner_user_id !== lic.owner_user_id ||
      lic.schedule_owner_organization_id !== lic.current_title_owner_organization_id ||
      lic.master_owner_organization_id !== lic.current_title_owner_organization_id ||
      Number(lic.schedule_rights_holder_share_percent) !== Number(lic.revenue_share_percent) ||
      Number(lic.schedule_loop_share_percent) !== 100 - Number(lic.revenue_share_percent) ||
      new Date(String(lic.schedule_effective_at)).getTime() !== new Date(lic.effective_at).getTime() ||
      new Date(String(lic.schedule_expires_at)).getTime() !== new Date(lic.expires_at).getTime())
    throw new Error("Licence terms no longer match the owner-matched title schedule");
  const [verifiedDocs] = await tx<{ master_ok: boolean; schedule_ok: boolean; ownership_ok: boolean }>`select
    exists (select 1 from bridge_creator_documents d where d.id=${lic.master_document_id}
      and d.owner_user_id=${lic.master_owner_user_id}
      and d.owner_organization_id is not distinct from ${lic.master_owner_organization_id}
      and d.status='VERIFIED' and d.revoked_at is null) as master_ok,
    exists (select 1 from bridge_legal_evidence_documents d where d.id::text=${lic.schedule_document_id}
      and d.title_id=${lic.title_id} and d.document_type='DISTRIBUTION_AGREEMENT'
      and d.status='UPLOAD_VERIFIED' and d.verified_at is not null) as schedule_ok,
    exists (select 1 from bridge_legal_evidence_documents d where d.id::text=${lic.ownership_evidence_document_id}
      and d.title_id=${lic.title_id} and d.document_type in ('OWNERSHIP_AGREEMENT','CHAIN_OF_TITLE','AUTHORIZATION_LETTER')
      and d.status='UPLOAD_VERIFIED' and d.verified_at is not null) as ownership_ok`;
  if (!verifiedDocs?.master_ok || !verifiedDocs?.schedule_ok || !verifiedDocs?.ownership_ok)
    throw new Error("Legal approval blocked: executed Master Agreement, title Schedule and ownership evidence must remain independently verified");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string }>`select status from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},updated_at=now() where id=${lic.id}`;
  await tx`update bridge_master_agreement_schedules set status='LEGAL_APPROVED',legal_reviewed_by=${actor.userId},legal_reviewed_at=now(),legal_review_note=${data.note},updated_at=now() where id=${lic.agreement_schedule_id} and status='OWNER_ACCEPTED'`;
  await tx`insert into bridge_legal_cases(title_id,status,evidence,restrictions,reviewed_by,reviewed_at)
    values (${lic.title_id},'APPROVED',${JSON.stringify([{grantId:lic.rights_grant_id,licenseId:lic.id,masterAgreementId:lic.master_agreement_id,scheduleId:lic.agreement_schedule_id,agreementVersion:lic.agreement_version,note:data.note}])}::jsonb,'[]'::jsonb,${actor.userId},now())`;
  await tx`update bridge_titles set status='LICENSING_READY',updated_at=now() where id=${lic.title_id} and status='RIGHTS_REVIEW'`;
  await tx`insert into bridge_title_events(title_id,from_status,to_status,actor_user_id,note)
    values (${lic.title_id},'RIGHTS_REVIEW','LICENSING_READY',${actor.userId},${data.note})`;
  await notifyTitleOwner(tx, {
    titleId: lic.title_id,
    eventKey: `title-license:${lic.id}:approved`,
    category: "LICENSING",
    title: "Bridge approved your digital licence",
    message: "Bridge has approved your title-specific digital licence. Your title remains unpublished until a destination-specific publication authorization is issued and its readiness checks pass.",
    targetPath: `/title/${lic.title_id}?tab=licensing`,
  });
  await audit(tx, actor.userId, lic.title_id, "license.digital_approved", { licenseId: lic.id, grantId: lic.rights_grant_id, masterAgreementId: lic.master_agreement_id, scheduleId: lic.agreement_schedule_id, note: data.note });
  return { status: "APPROVED" as const };
}

export const approveBridgeDigitalLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(approveLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => approveDigitalLicense(tx, actor, data));
  });

export const getOwnTitleLicenses = createServerFn({ method: "GET" })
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
      id: string; status: string; scope: string; exclusivity: string;
      revenue_share_percent: number; term_years: number; agreement_reference: string; master_agreement_version: string;
      schedule_reference: string; schedule_version: string; schedule_status: string;
      effective_at: string | Date; expires_at: string | Date;
      owner_accepted_at: string | Date | null; agreement_version: string;
      rights_grant_id: string; territories: string[]; languages: string[];
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      m.agreement_reference,m.agreement_version as master_agreement_version,s.schedule_reference,s.schedule_version,s.status as schedule_status,
      g.territories,g.languages
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_master_agreements m on m.id=l.master_agreement_id
      join bridge_master_agreement_schedules s on s.id=l.agreement_schedule_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row, effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
      owner_accepted_at: row.owner_accepted_at ? safeIsoDate(row.owner_accepted_at) : null,
    })) };
  });

export const listOwnTitleNotifications = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string; category: string; title: string; message: string; target_path: string;
      source_type: string; source_id: string; read_at: string | Date | null; created_at: string | Date;
    }>`select id,category,title,message,target_path,source_type,source_id,read_at,created_at
      from bridge_notifications where recipient_user_id=${actor.userId}
      order by created_at desc limit 100`;
    return { notifications: rows };
  });

export const markOwnTitleNotificationRead = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ notificationId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    await sql`update bridge_notifications set read_at=now()
      where id=${data.notificationId}::uuid and recipient_user_id=${actor.userId}`;
    return { ok: true };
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
      window_end: string;
      created_by: string;
    }>`select status,window_end,created_by from bridge_rights_grants where id=${data.grantId} and title_id=${data.titleId} for update`;
    if (!grant || grant.status !== "DRAFT") throw new Error("License draft is unavailable");
    if (grant.created_by === actor.userId && actor.internalRole !== "super_admin")
      throw new Error("Only the verified Super Admin may approve their own license draft");
    if (data.decision === "APPROVE" && new Date(grant.window_end) <= new Date())
      throw new Error("License has expired");
    await tx`insert into bridge_legal_cases(title_id,status,evidence,reviewed_by,reviewed_at)
      values (${data.titleId},${data.decision === "APPROVE" ? "APPROVED" : "REJECTED"},
      ${JSON.stringify([{ grantId: data.grantId, note: data.note }])}::jsonb,${actor.userId},now())`;
    await tx`update bridge_rights_grants set status=${data.decision === "APPROVE" ? "VALID" : "REVOKED"} where id=${data.grantId}`;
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

function safeIsoDate(value: string | Date | null | undefined) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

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
    const canReadLegal = canReadLegalReviewData(actor);
    const canReadQc = canReadQcReviewData(actor);
    const licenses = await sql<{
      id: string; title_id: string; status: string; scope: string; exclusivity: string;
      revenue_share_percent: number; term_years: number; effective_at: string | Date;
      expires_at: string | Date; owner_accepted_at: string | Date | null; agreement_version: string;
    }>`select id,title_id,status,scope,exclusivity,revenue_share_percent,term_years,effective_at,expires_at,owner_accepted_at,agreement_version
      from bridge_title_licenses where title_id=${data.titleId} and (owner_user_id=${actor.userId} or ${Boolean(actor.internalRole)})
      order by created_at desc limit 10`;
    const grants = canReadLegal ? await sql<{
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
        ownershipEvidenceDocumentId?: string;
        masterAgreementReference?: string;
        scheduleReference?: string;
        scheduleVersion?: string;
        commercialTerms?: { rightsOwnerSharePct: number; distributorSharePct: number; exploitationModel?: string; agreementVersion?: string };
      }>;
    }>`select id,status,territories,languages,window_start,window_end,exclusivity,evidence from bridge_rights_grants where title_id=${data.titleId} order by created_at desc` : [];
    const qcFindings = canReadQc ? await sql<{
      status: string;
      reviewed_at: string | Date;
      reviewer_findings: Array<{ note: string; masterKey: string | null; posterKey: string | null }>;
    }>`select status,reviewed_at,reviewer_findings from bridge_qc_cases where title_id=${data.titleId} order by created_at desc limit 1` : [];
    const qcStatus = canReadQc ? [] : await sql<{ status: string }>`select status from bridge_qc_cases where title_id=${data.titleId} order by created_at desc limit 1`;
    const legal = canReadLegal ? await sql<{ status: string; reviewed_at: string | Date }>`select status,reviewed_at from bridge_legal_cases where title_id=${data.titleId} order by created_at desc limit 1` : [];
    return {
      licenses: licenses.map((row) => ({ ...row, effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at), owner_accepted_at: row.owner_accepted_at ? safeIsoDate(row.owner_accepted_at) : null })),
      grants: grants.map((g) => ({ ...g, window_start: safeIsoDate(g.window_start), window_end: safeIsoDate(g.window_end) })),
      qc: canReadQc && qcFindings[0] ? { ...qcFindings[0], reviewed_at: safeIsoDate(qcFindings[0].reviewed_at) } : qcStatus[0] ? { status: qcStatus[0].status, reviewer_findings: [] } : null,
      legal: canReadLegal && legal[0] ? { ...legal[0], reviewed_at: safeIsoDate(legal[0].reviewed_at) } : null,
    };
  });

