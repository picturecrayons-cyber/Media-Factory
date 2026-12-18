import { createHash } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle, canOperateOnTitle, canReadLegalReviewData, canReadQcReviewData, type Actor } from "./rbac";
import { hasVerifiedMasterAndArtwork } from "./asset-roles";
import { loadTitle } from "./titles";
import { isExactFiveYearTerm, isOriginalLanguageOnly, loopLicenseInput } from "./workflow-policy";

const DEFAULT_DIGITAL_LICENSE = {
  scope: "DIGITAL_DISTRIBUTION",
  exclusivity: "NON_EXCLUSIVE",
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
    language: string;
  }>`select owner_user_id,owner_account_type,owner_organization_id,status,submission_type,language
    from bridge_titles where id=${data.titleId} for update`;
  if (
    !title ||
    !canOperateOnTitle(
      actor,
      { ownerUserId: title.owner_user_id, ownerAccountType: title.owner_account_type as "independent_creator" | "studio" | "buyer" | "investor", ownerOrganizationId: title.owner_organization_id },
      "title.update_own",
      "title.license",
    )
  ) throw new Error("Forbidden");
  if (title.submission_type !== "finished_film")
    throw new Error("The fast digital licence template is only available for finished-film submissions");
  if (title.status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW while its title-specific licence is prepared");
  if (!isOriginalLanguageOnly(title.language, data.languages))
    throw new Error("The proposal language must be exactly the title's recorded original language");
  if (!data.windowStart) throw new Error("An effective date is required");
  if (data.termType !== "FIXED_TERM")
    throw new Error("The current executed master-agreement schedule schema supports fixed-term licences only; perpetual schedules are not yet certified");
  if (!data.windowEnd || new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("A fixed-term licence requires a future expiry date after its start");
  if (!isExactFiveYearTerm(data.windowStart, data.windowEnd))
    throw new Error("The standard digital TVOD proposal must run for exactly five calendar years");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The controlled digital licence template is non-exclusive only");
  if (data.rightsOwnerSharePct !== 50 || data.distributorSharePct !== 50)
    throw new Error("The standard digital TVOD proposal is 50% rights-holder / 50% Crayons Loop");

  const [schedule] = await tx<{
    id: string;
    master_agreement_id: string;
    schedule_reference: string;
    schedule_version: string;
    executed_document_id: string;
    ownership_evidence_document_id: string;
    rights_holder_share_percent: number | string;
    loop_share_percent: number | string;
    territories: string[];
    languages: string[];
    media: string[];
    exclusivity: string;
    effective_at: string | Date;
    expires_at: string | Date;
  }>`select s.id,s.master_agreement_id,s.schedule_reference,s.schedule_version,
      s.executed_document_id,s.ownership_evidence_document_id,
      s.rights_holder_share_percent,s.loop_share_percent,s.territories,s.languages,s.media,
      s.exclusivity,s.effective_at,s.expires_at
    from bridge_master_agreement_schedules s
    join bridge_master_agreements ma on ma.id=s.master_agreement_id
    where s.title_id=${data.titleId}
      and s.owner_user_id=${title.owner_user_id}
      and s.owner_organization_id is not distinct from ${title.owner_organization_id}
      and s.status='ACTIVE'
      and s.owner_accepted_at is not null
      and s.legal_reviewed_at is not null
      and ma.owner_user_id=${title.owner_user_id}
      and ma.owner_organization_id is not distinct from ${title.owner_organization_id}
      and ma.status='EXECUTED'
      and ma.legal_reviewed_at is not null
      and exists (
        select 1 from bridge_creator_documents d
        where d.id=s.executed_document_id and d.status='VERIFIED' and d.revoked_at is null
      )
      and exists (
        select 1 from bridge_creator_documents d
        where d.id=s.ownership_evidence_document_id and d.status='VERIFIED' and d.revoked_at is null
      )
      and exists (
        select 1 from bridge_title_document_links dl
        where dl.title_id=s.title_id and dl.document_id=s.executed_document_id
          and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
      )
      and exists (
        select 1 from bridge_title_document_links dl
        where dl.title_id=s.title_id and dl.document_id=s.ownership_evidence_document_id
          and dl.evidence_type in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
      )
    order by s.updated_at desc
    limit 1
    for update of s,ma`;
  if (!schedule)
    throw new Error("An executed, owner-accepted and legally reviewed master-agreement schedule for this exact title is required before creating a licence");
  const sameValues = (left: string[], right: string[]) =>
    JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
  if (
    schedule.schedule_reference !== data.agreementReference ||
    schedule.ownership_evidence_document_id !== data.ownershipReference ||
    Number(schedule.rights_holder_share_percent) !== data.rightsOwnerSharePct ||
    Number(schedule.loop_share_percent) !== data.distributorSharePct ||
    schedule.exclusivity !== data.exclusivity ||
    !sameValues(schedule.territories, ["WORLDWIDE"]) ||
    !sameValues(schedule.languages, [title.language]) ||
    !sameValues(data.languages, [title.language]) ||
    !schedule.media.includes("TVOD") ||
    new Date(schedule.effective_at).getTime() !== new Date(data.windowStart).getTime() ||
    new Date(schedule.expires_at).getTime() !== new Date(data.windowEnd).getTime()
  ) throw new Error("The requested licence must exactly match the executed title-specific master-agreement schedule");
  const agreementVersion = schedule.schedule_version;
  const startAt = new Date(schedule.effective_at);
  const endAt = new Date(schedule.expires_at);
  const termYears = (endAt.getTime() - startAt.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0 || !isExactFiveYearTerm(startAt, endAt))
    throw new Error("The executed agreement schedule must have the exact five-year standard term");

  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(schedule.territories)}::jsonb,${JSON.stringify(schedule.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${schedule.effective_at},${schedule.expires_at},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        agreementReference: schedule.schedule_reference,
        ownershipReference: schedule.ownership_evidence_document_id,
        masterAgreementId: schedule.master_agreement_id,
        agreementScheduleId: schedule.id,
        executedDocumentId: schedule.executed_document_id,
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,requested_rights_model,requested_term_type,
    rights_owner_share_percent,distributor_share_percent,requested_third_party_distribution_policy,
    master_agreement_id,agreement_schedule_id,agreement_document_id
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${schedule.effective_at},${schedule.expires_at},
    ${agreementVersion},${actor.userId},'DIGITAL_NON_EXCLUSIVE','FIXED_TERM',
    ${data.rightsOwnerSharePct},${data.distributorSharePct},'BRIDGE_APPROVAL_REQUIRED',
    ${schedule.master_agreement_id},${schedule.id},${schedule.executed_document_id}
  ) returning id`;
  await tx`update bridge_titles set updated_at=now() where id=${data.titleId}`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal from executed schedule ${schedule.schedule_reference} with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share. Review the exact agreement, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, masterAgreementId: schedule.master_agreement_id,
    agreementScheduleId: schedule.id, agreementVersion, ownerAcceptanceRequired: true,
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

const attachDraftEvidenceInput = z.object({
  grantId: z.string().uuid(),
  documentId: z.string().trim().min(8).max(160),
  evidenceType: z.enum(["OWNERSHIP_CHAIN_OF_TITLE", "EXECUTED_DISTRIBUTION_AGREEMENT"]),
});

export async function attachEvidenceToExistingDraft(
  tx: Sql,
  actor: Actor,
  input: z.infer<typeof attachDraftEvidenceInput>,
) {
  const data = attachDraftEvidenceInput.parse(input);
  const [grant] = await tx<{
    id: string;
    title_id: string;
    status: string;
    evidence: Array<Record<string, unknown>>;
  }>`select id,title_id,status,evidence from bridge_rights_grants where id=${data.grantId} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Only an existing DRAFT rights grant can receive evidence updates");

  const [title] = await tx<{
    owner_user_id: string;
    owner_account_type: string;
    owner_organization_id: string | null;
  }>`select owner_user_id,owner_account_type,owner_organization_id from bridge_titles where id=${grant.title_id} for update`;
  if (!title || !canOperateOnTitle(
    actor,
    { ownerUserId: title.owner_user_id, ownerAccountType: title.owner_account_type as "independent_creator" | "studio" | "buyer" | "investor", ownerOrganizationId: title.owner_organization_id },
    "title.update_own",
    "title.license",
  )) throw new Error("Forbidden");

  const allowedTypes = data.evidenceType === "OWNERSHIP_CHAIN_OF_TITLE"
    ? ["OWNERSHIP_CHAIN_OF_TITLE"]
    : ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"];
  const [document] = await tx<{
    id: string;
    document_type: string;
    file_name: string;
  }>`select d.id,d.document_type,d.file_name
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where d.id=${data.documentId}
      and dl.title_id=${grant.title_id}
      and dl.evidence_type=any(${allowedTypes}::text[])
      and d.document_type=any(${allowedTypes}::text[])
      and d.status='VERIFIED' and d.revoked_at is null
      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )
    limit 1`;
  if (!document) throw new Error("A verified, title-linked document of the required evidence type is required");

  const alreadyAttached = await tx<{ exists: boolean }>`select exists(
    select 1 from jsonb_array_elements(coalesce((select evidence from bridge_rights_grants where id=${grant.id}), '[]'::jsonb)) item
    where item->>'documentId'=${document.id}
  ) as exists`;
  if (alreadyAttached[0]?.exists) return { grantId: grant.id, documentId: document.id, status: "DRAFT" as const, alreadyAttached: true };

  const referenceKey = data.evidenceType === "OWNERSHIP_CHAIN_OF_TITLE"
    ? "ownershipReference"
    : "agreementReference";
  const entry = {
    type: data.evidenceType,
    documentId: document.id,
    [referenceKey]: document.id,
    fileName: document.file_name,
    verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
    source: "bridge_creator_documents",
    recorded_at: new Date().toISOString(),
  };
  await tx`update bridge_rights_grants
    set evidence=coalesce(evidence,'[]'::jsonb) || ${JSON.stringify([entry])}::jsonb
    where id=${grant.id} and status='DRAFT'`;
  await tx`update bridge_titles set updated_at=now() where id=${grant.title_id}`;
  if (data.evidenceType === "EXECUTED_DISTRIBUTION_AGREEMENT") {
    await tx`update bridge_title_licenses set agreement_document_id=${document.id},updated_at=now()
      where rights_grant_id=${grant.id} and status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED')`;
  }
  await audit(tx, actor.userId, grant.title_id, "license.draft_evidence_attached", {
    grantId: grant.id,
    documentId: document.id,
    evidenceType: data.evidenceType,
    grantStatusRemains: "DRAFT",
  });
  return { grantId: grant.id, documentId: document.id, status: "DRAFT" as const, alreadyAttached: false };
}

export const attachDraftEvidence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(attachDraftEvidenceInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => attachEvidenceToExistingDraft(tx, actor, data));
  });

const acceptLicenseInput = z.object({
  licenseId: z.string().uuid(),
  agreementVersion: z.string().trim().min(8).max(160),
  authorityConfirmed: z.literal(true),
  agreementAccepted: z.literal(true),
});

export async function acceptDigitalLicense(tx: Sql, actor: Actor, data: z.infer<typeof acceptLicenseInput>) {
  data = acceptLicenseInput.parse(data);
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{
    rights_grant_id: string;
    revenue_share_percent: number | string;
    rights_owner_share_percent: number | string;
    distributor_share_percent: number | string;
    scope: string;
    exclusivity: string;
    effective_at: string | Date;
    expires_at: string | Date | null;
    requested_term_type: string | null;
    requested_rights_model: string | null;
    requested_third_party_distribution_policy: string | null;
    agreement_document_id: string | null;
    territories: string[];
    languages: string[];
    media: string[];
    evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>;
  }>`select l.rights_grant_id,l.revenue_share_percent,l.rights_owner_share_percent,l.distributor_share_percent,
      l.scope,l.exclusivity,l.effective_at,l.expires_at,l.requested_term_type,l.requested_rights_model,
      l.requested_third_party_distribution_policy,l.agreement_document_id,
      g.territories,g.languages,g.media,g.evidence
    from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
    where l.id=${lic.id} for update of l,g`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      Number(snapshot?.revenue_share_percent) !== Number(terms?.rightsOwnerSharePct) ||
      Number(snapshot?.rights_owner_share_percent) !== Number(terms?.rightsOwnerSharePct) ||
      Number(snapshot?.distributor_share_percent) !== Number(terms?.distributorSharePct) ||
      Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct) !== 100 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version ||
      snapshot?.requested_rights_model !== "DIGITAL_NON_EXCLUSIVE" ||
      snapshot?.requested_third_party_distribution_policy !== "BRIDGE_APPROVAL_REQUIRED" ||
      (snapshot?.requested_term_type === "PERPETUAL" ? snapshot?.expires_at !== null : !snapshot?.expires_at))
    throw new Error("Owner acceptance requires the exact immutable title-specific non-exclusive TVOD agreement snapshot");
  const agreementSnapshot = {
    licenseId: lic.id,
    titleId: lic.title_id,
    ownerUserId: lic.owner_user_id,
    rightsGrantId: snapshot.rights_grant_id,
    agreementVersion: lic.agreement_version,
    scope: snapshot.scope,
    exclusivity: snapshot.exclusivity,
    rightsOwnerSharePct: Number(snapshot.rights_owner_share_percent),
    distributorSharePct: Number(snapshot.distributor_share_percent),
    effectiveAt: new Date(snapshot.effective_at).toISOString(),
    expiresAt: snapshot.expires_at ? new Date(snapshot.expires_at).toISOString() : null,
    termType: snapshot.requested_term_type,
    rightsModel: snapshot.requested_rights_model,
    thirdPartyDistributionPolicy: snapshot.requested_third_party_distribution_policy,
    territories: snapshot.territories,
    languages: snapshot.languages,
    media: snapshot.media,
    agreementDocumentId: snapshot.agreement_document_id,
    commercialTerms: terms,
  };
  const agreementSnapshotJson = JSON.stringify(agreementSnapshot);
  const agreementSha256 = createHash("sha256").update(agreementSnapshotJson).digest("hex");
  await tx`insert into bridge_title_license_acceptances (
      license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,
      authority_confirmed,agreement_accepted
    ) values (
      ${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${agreementSnapshotJson}::jsonb,${data.authorityConfirmed},${data.agreementAccepted}
    )`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
  await tx`update bridge_titles set updated_at=now() where id=${lic.title_id}`;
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
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    master_agreement_id: string; agreement_schedule_id: string;
    status: string; effective_at: string | null; expires_at: string | null; created_by: string; agreement_version: string; title_status: string; title_language: string;
    requested_rights_model: string | null; requested_term_type: string | null; requested_third_party_distribution_policy: string | null;
    rights_owner_share_percent: number | null; distributor_share_percent: number | null; agreement_document_id: string | null;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.master_agreement_id,l.agreement_schedule_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,t.status as title_status,
    l.requested_rights_model,l.requested_term_type,l.requested_third_party_distribution_policy,
    l.rights_owner_share_percent,l.distributor_share_percent,l.agreement_document_id,t.language as title_language
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [ownerAcceptance] = await tx<{
    owner_user_id: string;
    agreement_version: string;
    agreement_sha256: string;
    authority_confirmed: boolean;
    agreement_accepted: boolean;
  }>`select owner_user_id,agreement_version,agreement_sha256,authority_confirmed,agreement_accepted
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
    limit 1`;
  if (
    !ownerAcceptance ||
    ownerAcceptance.owner_user_id !== lic.owner_user_id ||
    ownerAcceptance.agreement_version !== lic.agreement_version ||
    !/^[a-f0-9]{64}$/.test(ownerAcceptance.agreement_sha256) ||
    !ownerAcceptance.authority_confirmed ||
    !ownerAcceptance.agreement_accepted
  ) throw new Error("Immutable owner acceptance evidence with authority and agreement confirmations is required");
  const [schedule] = await tx<{
    id: string;
    master_agreement_id: string;
    schedule_version: string;
    executed_document_id: string;
    ownership_evidence_document_id: string;
    rights_holder_share_percent: number | string;
    loop_share_percent: number | string;
    territories: string[];
    languages: string[];
    effective_at: string | Date;
    expires_at: string | Date;
    status: string;
    owner_accepted_at: string | Date | null;
    legal_reviewed_at: string | Date | null;
    master_status: string;
    master_legal_reviewed_at: string | Date | null;
  }>`select s.id,s.master_agreement_id,s.schedule_version,s.executed_document_id,
      s.ownership_evidence_document_id,s.rights_holder_share_percent,s.loop_share_percent,
      s.territories,s.languages,s.effective_at,s.expires_at,s.status,s.owner_accepted_at,s.legal_reviewed_at,
      ma.status as master_status,ma.legal_reviewed_at as master_legal_reviewed_at
    from bridge_master_agreement_schedules s
    join bridge_master_agreements ma on ma.id=s.master_agreement_id
    where s.id=${lic.agreement_schedule_id}
      and s.master_agreement_id=${lic.master_agreement_id}
      and s.title_id=${lic.title_id}
      and s.owner_user_id=${lic.owner_user_id}
      and s.status='ACTIVE'
      and s.owner_accepted_at is not null
      and s.legal_reviewed_at is not null
      and ma.status='EXECUTED'
      and ma.legal_reviewed_at is not null
      and exists (select 1 from bridge_creator_documents d where d.id=s.executed_document_id and d.status='VERIFIED' and d.revoked_at is null)
      and exists (select 1 from bridge_creator_documents d where d.id=s.ownership_evidence_document_id and d.status='VERIFIED' and d.revoked_at is null)
    limit 1 for update of s,ma`;
  if (
    !schedule ||
    schedule.executed_document_id !== lic.agreement_document_id ||
    schedule.schedule_version !== lic.agreement_version ||
    lic.requested_term_type !== "FIXED_TERM" ||
    !lic.effective_at || !lic.expires_at ||
    new Date(schedule.effective_at).getTime() !== new Date(lic.effective_at).getTime() ||
    new Date(schedule.expires_at).getTime() !== new Date(lic.expires_at).getTime() ||
    Number(schedule.rights_holder_share_percent) !== Number(lic.rights_owner_share_percent) ||
    Number(schedule.loop_share_percent) !== Number(lic.distributor_share_percent) ||
    JSON.stringify([...(schedule.territories || [])].sort()) !== JSON.stringify(["WORLDWIDE"]) ||
    !isOriginalLanguageOnly(lic.title_language, schedule.languages || [])
  ) throw new Error("The active executed master-agreement schedule must still match the accepted title licence and original language");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (!lic.effective_at || new Date(lic.effective_at) > new Date()) throw new Error("Licence effective date has not started");
  if (lic.requested_term_type !== "FIXED_TERM" && lic.requested_term_type !== "PERPETUAL")
    throw new Error("A verified fixed-term or perpetual term type is required");
  if (lic.requested_term_type === "FIXED_TERM" && (!lic.expires_at || new Date(lic.expires_at) <= new Date()))
    throw new Error("Fixed-term licence has expired or has no expiry date");
  // The current licence schema only supports FIXED_TERM approvals. PERPETUAL remains
  // a future capability and must not be accepted until the schema and agreement
  // schedule can represent it without ambiguity.
  if (!lic.agreement_document_id) throw new Error("An executed, title-linked distribution agreement must be attached before legal approval");
  if (lic.requested_rights_model !== "DIGITAL_NON_EXCLUSIVE" ||
      lic.requested_third_party_distribution_policy !== "BRIDGE_APPROVAL_REQUIRED" ||
      !Number.isFinite(Number(lic.rights_owner_share_percent)) ||
      !Number.isFinite(Number(lic.distributor_share_percent)) ||
      Number(lic.rights_owner_share_percent) + Number(lic.distributor_share_percent) !== 100)
    throw new Error("Approved rights model, title-specific revenue shares and distribution policy must be complete");
  const [grant] = await tx<{ status: string; evidence: Array<{ documentId?: string; type?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!terms || Number(terms.rightsOwnerSharePct) !== Number(lic.rights_owner_share_percent) ||
      Number(terms.distributorSharePct) !== Number(lic.distributor_share_percent) ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("The signed agreement terms must exactly match the owner-accepted licence snapshot");
  const evidenceReviews = await tx<{ evidence_type: string; document_id: string; decision: string | null }>`select dl.evidence_type,dl.document_id,latest.decision
    from bridge_title_document_links dl
    join bridge_creator_documents d on d.id=dl.document_id
    left join lateral (
      select decision from bridge_legal_evidence_reviews r
      where r.title_id=dl.title_id and r.document_id=dl.document_id and r.source_kind='creator_document'
      order by reviewed_at desc limit 1
    ) latest on true
    where dl.title_id=${lic.title_id} and d.status='VERIFIED' and d.revoked_at is null
      and (dl.document_id=${lic.agreement_document_id} or dl.evidence_type in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE'))
  `;
  const agreementReviewed = evidenceReviews.some((row) => row.document_id === lic.agreement_document_id && row.decision === "ACCEPTED_AS_EVIDENCE");
  const ownershipReviewed = evidenceReviews.some((row) => row.document_id === schedule.ownership_evidence_document_id && ["OWNERSHIP_CHAIN_OF_TITLE", "CHAIN_OF_TITLE"].includes(row.evidence_type) && row.decision === "ACCEPTED_AS_EVIDENCE");
  if (!agreementReviewed || !ownershipReviewed)
    throw new Error("Independent legal approval of both the executed agreement and ownership chain is required");
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',
    approved_rights_model=requested_rights_model,
    approved_term_type=requested_term_type,
    approved_third_party_distribution_policy=requested_third_party_distribution_policy,
    agreement_document_id=${lic.agreement_document_id},
    approved_at=now(),approved_by=${actor.userId},updated_at=now()
    where id=${lic.id}`;
  await tx`insert into bridge_legal_cases(title_id,status,evidence,restrictions,reviewed_by,reviewed_at)
    values (${lic.title_id},'APPROVED',${JSON.stringify([{grantId:lic.rights_grant_id,licenseId:lic.id,agreementVersion:lic.agreement_version,note:data.note}])}::jsonb,'[]'::jsonb,${actor.userId},now())`;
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
  await audit(tx, actor.userId, lic.title_id, "license.digital_approved", { licenseId: lic.id, grantId: lic.rights_grant_id, note: data.note });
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
      revenue_share_percent: number; term_years: number;
      effective_at: string | Date; expires_at: string | Date;
      owner_accepted_at: string | Date | null; agreement_version: string;
      rights_grant_id: string; territories: string[]; languages: string[];
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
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

