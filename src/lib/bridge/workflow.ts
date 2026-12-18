import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle, canOperateOnTitle, canReadLegalReviewData, canReadQcReviewData, type Actor } from "./rbac";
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
  // TVOD evidence drafting requires licensing authority; legal approval is checked separately.
  // Draft creation is a licensing operation, not a legal approval action.
  // Admin/Super Admin may prepare evidence; only Legal Reviewer/Super Admin may approve it.
  assertPermission(actor, "title.license");
  const [title] = await tx<{
    owner_user_id: string;
    owner_account_type: string;
    owner_organization_id: string | null;
    status: string;
  }>`select owner_user_id,owner_account_type,owner_organization_id,status from bridge_titles where id=${data.titleId} for update`;
  if (
    !title ||
    !canOperateOnTitle(
      actor,
      { ownerUserId: title.owner_user_id, ownerAccountType: title.owner_account_type as "independent_creator" | "studio" | "buyer" | "investor", ownerOrganizationId: title.owner_organization_id },
      "title.update_own",
      "title.license",
    )
  )
    throw new Error("Forbidden");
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
  stage: z.enum(["QC", "LEGAL", "SUPER_ADMIN"]),
  decision: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().min(8).max(2000),
  grantId: z.string().uuid().optional(),
});

const assignLegalReviewerInput = z.object({
  titleId: z.string().min(8),
  reviewerUserId: z.string().trim().min(1).max(256),
  reason: z.string().trim().min(8).max(1000),
  independenceConfirmed: z.literal(true),
});

export async function assignTitleLegalReviewer(
  tx: Sql,
  actor: Actor,
  input: z.infer<typeof assignLegalReviewerInput>,
) {
  const data = assignLegalReviewerInput.parse(input);
  if (!actor.emailVerified || actor.internalRole !== "super_admin")
    throw new Error("Verified Super Admin permission is required to assign a Legal Reviewer");
  assertPermission(actor, "title.rights_review");
  const [title] = await tx<{ status: string; owner_user_id: string; owner_organization_id: string | null }>`select status,owner_user_id,owner_organization_id
    from bridge_titles where id=${data.titleId} for update`;
  if (!title || title.status !== "RIGHTS_REVIEW") throw new Error("Title must be in RIGHTS_REVIEW");
  if (actor.userId === title.owner_user_id) throw new Error("Title owner cannot assign its independent Legal Reviewer");
  const [assignerConflict] = await tx<{ conflicted: boolean }>`select (
      exists (select 1 from bridge_organization_memberships m
        where m.user_id=${actor.userId} and m.organization_id=${title.owner_organization_id} and m.status='ACTIVE')
      or exists (select 1 from bridge_assets a where a.title_id=${data.titleId} and a.created_by=${actor.userId})
      or exists (select 1 from bridge_rights_grants g where g.title_id=${data.titleId} and g.created_by=${actor.userId})
    ) as conflicted`;
  if (assignerConflict?.conflicted) throw new Error("A title owner-organization member, uploader or grant author cannot assign the independent reviewer");
  const [candidate] = await tx<{ user_id: string }>`select p.user_id from bridge_profiles p
    where p.user_id=${data.reviewerUserId} and p.internal_role='legal_reviewer' and p.email_verified=true
      and p.user_id<>${title.owner_user_id}
      and not exists (select 1 from bridge_organization_memberships m
        where m.user_id=p.user_id and m.organization_id=${title.owner_organization_id} and m.status='ACTIVE')
      and not exists (select 1 from bridge_assets a
        where a.title_id=${data.titleId} and a.created_by=p.user_id)
      and not exists (select 1 from bridge_rights_grants g
        where g.title_id=${data.titleId} and g.created_by=p.user_id)
    limit 1`;
  if (!candidate) throw new Error("Selected account is not an eligible independent verified Legal Reviewer");
  const [existing] = await tx<{ id: string }>`select id from bridge_title_legal_reviewer_assignments
    where title_id=${data.titleId} and status='ACTIVE' limit 1 for update`;
  if (existing) throw new Error("An active Legal Reviewer is already assigned to this title");
  await tx`insert into bridge_title_legal_reviewer_assignments(
      title_id,reviewer_user_id,assigned_by,reason,reviewer_role,status
    ) values (${data.titleId},${data.reviewerUserId},${actor.userId},${data.reason},'LEGAL','ACTIVE')`;
  await audit(tx,actor.userId,data.titleId,"legal.reviewer_assigned",{
    reviewerUserId:data.reviewerUserId,reason:data.reason,independenceConfirmed:data.independenceConfirmed,
  });
  return { status: "ACTIVE" as const, reviewerUserId: data.reviewerUserId };
}

export const assignBridgeLegalReviewer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(assignLegalReviewerInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => assignTitleLegalReviewer(tx, actor, data));
  });

export async function reviewWorkflow(tx: Sql, actor: Actor, data: z.infer<typeof reviewInput>) {
  data = reviewInput.parse(data);
  const requiredPermission = data.stage === "QC"
    ? "title.qc_review"
    : data.stage === "LEGAL"
      ? "title.rights_review"
      : "title.license";
  assertPermission(actor, requiredPermission);
  const [title] = await tx<{
    status: string;
    master_key: string | null;
    poster_key: string | null;
    owner_user_id: string;
    owner_organization_id: string | null;
  }>`select status,master_key,poster_key,owner_user_id,owner_organization_id
    from bridge_titles where id=${data.titleId} for update`;
  if (!title) throw new Error("Not found");

  if (data.stage === "QC") {
    if (title.status !== "QC_REVIEW") throw new Error("Title must be in QC_REVIEW");
    const versions = await tx<{
      id: string;
      s3_key: string;
      checksum_sha256: string | null;
      byte_size: number | null;
      processing_state: string;
      asset_key: string;
      asset_checksum: string | null;
      asset_byte_size: number | null;
      storage_verified_at: string | Date | null;
      storage_provider: string | null;
      storage_bucket: string | null;
      verified_object_key: string | null;
      storage_business_state: string;
      restore_state: string;
      legal_hold: boolean;
      commercial_hold: boolean;
      version_asset_group: string;
      version_asset_type: string;
    }>`select v.id,v.s3_key,v.checksum_sha256,v.byte_size,v.processing_state,
        v.asset_group as version_asset_group,v.asset_type as version_asset_type,
        a.s3_key as asset_key,a.checksum_sha256 as asset_checksum,
        a.byte_size as asset_byte_size,a.storage_verified_at,a.storage_provider,
        a.storage_bucket,a.verified_object_key,a.storage_business_state,a.restore_state,
        a.legal_hold,a.commercial_hold
      from bridge_assets a
      join bridge_asset_versions v on v.id=a.asset_version_id and v.title_id=a.title_id
      where a.title_id=${data.titleId} and a.kind='master'
        and a.s3_key=${title.master_key} and a.byte_size>0
      order by a.created_at desc limit 1`;
    const version = versions[0];
    const checksum = version?.checksum_sha256?.toLowerCase();
    const assetChecksum = version?.asset_checksum?.toLowerCase();
    const validVersion = Boolean(
      version &&
      version.processing_state === "PASSED" &&
      version.version_asset_group === "VIDEO" &&
      version.version_asset_type === "MASTER" &&
      version.storage_provider === "OCI" &&
      Boolean(version.storage_bucket) &&
      version.storage_verified_at &&
      version.verified_object_key === version.asset_key &&
      version.storage_business_state.toUpperCase() === "ACTIVE" &&
      version.restore_state.toUpperCase() === "READY" &&
      !version.legal_hold && !version.commercial_hold &&
      /^[a-f0-9]{64}$/.test(checksum ?? "") &&
      checksum === assetChecksum &&
      version.s3_key === version.asset_key &&
      Number(version.byte_size) > 0 &&
      Number(version.byte_size) === Number(version.asset_byte_size)
    );
    const artwork = await tx<{ id: string; kind: string; s3_key: string }>`select id,kind,s3_key
      from bridge_assets where title_id=${data.titleId} and byte_size>0`;
    const [verifiedArtwork] = await tx<{ verified: boolean }>`select exists(
      select 1 from bridge_assets
      where title_id=${data.titleId} and s3_key=${title.poster_key}
        and byte_size>0 and storage_verified_at is not null
        and storage_provider='OCI' and storage_bucket is not null
        and verified_object_key=s3_key
        and storage_business_state='ACTIVE' and restore_state='READY'
        and legal_hold=false and commercial_hold=false
        and checksum_sha256 is not null and length(checksum_sha256)=64
        and checksum_sha256 !~ '[^0-9a-f]'
    ) as verified`;
    if (data.decision === "APPROVE" && (!validVersion || !verifiedArtwork?.verified ||
      !hasVerifiedMasterAndArtwork(artwork, title.master_key, title.poster_key))) {
      throw new Error("A storage-verified current master with matching SHA-256 Asset Version and verified artwork is required");
    }
    await tx`insert into bridge_qc_cases(title_id,asset_version_id,status,reviewer_findings,reviewed_by,reviewed_at)
      values (${data.titleId},${data.decision === "APPROVE" ? version!.id : null},
        ${data.decision === "APPROVE" ? "PASSED" : "ACTION_REQUIRED"},
        ${JSON.stringify([{ note: data.note, masterKey: title.master_key, posterKey: title.poster_key,
          assetVersionId: data.decision === "APPROVE" ? version!.id : null,
          checksumSha256: data.decision === "APPROVE" ? checksum : null }])}::jsonb,
        ${actor.userId},now())`;
    const next = data.decision === "APPROVE" ? "RIGHTS_REVIEW" : "PREPARING";
    await tx`update bridge_titles set status=${next},updated_at=now() where id=${data.titleId}`;
    await tx`insert into bridge_title_events(title_id,from_status,to_status,actor_user_id,note)
      values (${data.titleId},${title.status},${next},${actor.userId},${data.note})`;
    await audit(tx,actor.userId,data.titleId,`workflow.qc.${data.decision.toLowerCase()}`,
      { assetVersionId: data.decision === "APPROVE" ? version!.id : null });
    return { status: next };
  }

  if (!data.grantId) throw new Error("Select a license draft");
  const [grant] = await tx<{
    id: string;
    status: string;
    window_end: string | Date | null;
    created_by: string;
    territories: unknown;
    languages: unknown;
    media: unknown;
    evidence: unknown;
  }>`select id,status,window_end,created_by,territories,languages,media,evidence
    from bridge_rights_grants where id=${data.grantId} and title_id=${data.titleId} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("License draft is unavailable");

  if (data.stage === "LEGAL") {
    if (title.status !== "RIGHTS_REVIEW") throw new Error("Title must be in RIGHTS_REVIEW");
    if (actor.internalRole !== "legal_reviewer") throw new Error("An assigned Legal Reviewer is required");
    if (grant.created_by === actor.userId || title.owner_user_id === actor.userId)
      throw new Error("A title owner or license author cannot independently review this title");
    const [reviewer] = await tx<{ user_id: string }>`select p.user_id
      from bridge_profiles p
      join bridge_title_legal_reviewer_assignments a
        on a.reviewer_user_id=p.user_id and a.title_id=${data.titleId}
      join bridge_profiles assigner
        on assigner.user_id=a.assigned_by
        and assigner.internal_role='super_admin' and assigner.email_verified=true
      where p.user_id=${actor.userId} and p.internal_role='legal_reviewer'
        and p.email_verified=true and a.status='ACTIVE' and a.reviewer_role='LEGAL'
        and a.assigned_by<>${actor.userId}
        and a.assigned_by<>${title.owner_user_id}
        and a.assigned_by<>${grant.created_by}
        and not exists (
          select 1 from bridge_organization_memberships m
          where m.user_id=assigner.user_id and m.organization_id=${title.owner_organization_id}
            and m.status='ACTIVE'
        )
        and not exists (
          select 1 from bridge_assets u
          where u.title_id=${data.titleId} and u.created_by=assigner.user_id
        )
        and not exists (
          select 1 from bridge_organization_memberships m
          where m.user_id=p.user_id and m.organization_id=${title.owner_organization_id}
            and m.status='ACTIVE'
        )
        and not exists (
          select 1 from bridge_assets u
          where u.title_id=${data.titleId} and u.created_by=p.user_id
        )
      limit 1`;
    if (!reviewer) throw new Error("No valid independent Legal Reviewer assignment exists for this title");
    if (data.decision === "APPROVE" && (!grant.window_end || new Date(grant.window_end) <= new Date()))
      throw new Error("License has expired or has no valid end date");
    await tx`insert into bridge_legal_review_events(title_id,grant_id,reviewer_user_id,decision,reviewer_note)
      values (${data.titleId},${data.grantId},${actor.userId},${data.decision},${data.note})`;
    await tx`insert into bridge_legal_cases(title_id,status,evidence,reviewed_by,reviewed_at)
      values (${data.titleId},${data.decision === "APPROVE" ? "IN_REVIEW" : "REJECTED"},
        ${JSON.stringify([{ grantId: data.grantId, note: data.note, independentReviewer: true }])}::jsonb,
        ${actor.userId},now())`;
    // Legal review is evidence assessment only. It never makes a grant VALID.
    await audit(tx,actor.userId,data.titleId,`workflow.legal.${data.decision.toLowerCase()}`,
      { grantId: data.grantId, awaitingSuperAdmin: data.decision === "APPROVE" });
    return { status: title.status, awaitingSuperAdmin: data.decision === "APPROVE" };
  }

  if (actor.internalRole !== "super_admin") throw new Error("Only Super Admin may provide final rights approval");
  if (title.status !== "RIGHTS_REVIEW") throw new Error("Title must remain in RIGHTS_REVIEW until final approval");
  if (title.owner_user_id === actor.userId) throw new Error("Title owner cannot provide final rights approval");
  if (grant.created_by === actor.userId) throw new Error("The license author cannot provide final rights approval");
  const [uploadedByFinalApprover] = await tx<{ exists: boolean }>`select exists(
    select 1 from bridge_assets where title_id=${data.titleId} and created_by=${actor.userId}
  ) as exists`;
  if (uploadedByFinalApprover?.exists) throw new Error("A master or asset uploader cannot provide final rights approval");
  const [legalReview] = await tx<{ reviewer_user_id: string }>`select reviewer_user_id
    from bridge_legal_review_events
    where title_id=${data.titleId} and grant_id=${data.grantId} and decision='APPROVE'
      and reviewer_user_id<>${actor.userId}
    order by created_at desc limit 1`;
  if (data.decision === "APPROVE" && !legalReview)
    throw new Error("A separate independent Legal Reviewer approval is required before Super Admin approval");
  if (data.decision === "APPROVE" && (!grant.window_end || new Date(grant.window_end) <= new Date()))
    throw new Error("License has expired or has no valid end date");
  if (data.decision === "APPROVE") {
    const [license] = await tx<{
      id: string; status: string; owner_user_id: string; agreement_version: string;
      effective_at: string | Date; expires_at: string | Date; created_by: string;
    }>`select id,status,owner_user_id,agreement_version,effective_at,expires_at,created_by
      from bridge_title_licenses
      where title_id=${data.titleId} and rights_grant_id=${data.grantId}
      for update`;
    if (!license || license.status !== "OWNER_ACCEPTED" ||
        license.owner_user_id !== title.owner_user_id ||
        license.created_by === actor.userId || license.created_by === title.owner_user_id)
      throw new Error("The exact owner-accepted title licence is required before Super Admin final approval");

    const [acceptance] = await tx<{
      agreement_sha256: string; agreement_version: string; owner_user_id: string;
      authority_confirmed: boolean; agreement_accepted: boolean;
      agreement_snapshot: Record<string, unknown>;
    }>`select agreement_sha256,agreement_version,owner_user_id,authority_confirmed,agreement_accepted,agreement_snapshot
      from bridge_title_license_acceptances
      where license_id=${license.id} and title_id=${data.titleId}
        and owner_user_id=${title.owner_user_id} and agreement_version=${license.agreement_version}
      for update`;
    if (!acceptance || !acceptance.authority_confirmed || !acceptance.agreement_accepted ||
        acceptance.agreement_version !== license.agreement_version ||
        !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
      throw new Error("Immutable owner acceptance of the exact title-specific agreement is required");

    const [grantTerms] = await tx<{
      evidence: Array<{
        type?: string; documentId?: string;
        commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string };
      }>;
      territories: string[]; languages: string[]; media: string[];
    }>`select evidence,territories,languages,media
      from bridge_rights_grants where id=${data.grantId} and title_id=${data.titleId}
      for update`;
    const agreementEvidence = grantTerms?.evidence?.find((item) => item.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && item.documentId);
    const ownershipEvidence = grantTerms?.evidence?.find((item) => item.type === "OWNERSHIP_CHAIN_OF_TITLE" && item.documentId);
    const terms = grantTerms?.evidence?.find((item) => item.commercialTerms)?.commercialTerms;
    if (!grantTerms || !agreementEvidence?.documentId || !ownershipEvidence?.documentId ||
        !terms || terms.exploitationModel !== "TVOD" || terms.agreementVersion !== license.agreement_version ||
        !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
        Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000)
      throw new Error("Owner-accepted negotiated TVOD terms must match the selected grant and total exactly 100%");

    const docs = await tx<{
      id: string; document_type: string; evidence_type: string;
      checksum_sha256: string | null; verified_at: string | Date | null;
    }>`select d.id,d.document_type,dl.evidence_type,d.checksum_sha256,d.verified_at
      from bridge_creator_documents d
      join bridge_title_document_links dl on dl.document_id=d.id
      where dl.title_id=${data.titleId}
        and d.id=any(${[agreementEvidence.documentId,ownershipEvidence.documentId]}::text[])
        and d.status='VERIFIED' and d.revoked_at is null
        and d.verified_at is not null
        and d.checksum_sha256 ~ '^[0-9a-f]{64}(title_id,grant_id,approval_gate,scope_snapshot,note,approved_by,approved_at)
      values (${data.titleId},${data.grantId},'LEGAL_SCOPE',
        ${JSON.stringify({ territories: grant.territories, languages: grant.languages, media: grant.media, evidence: grant.evidence })}::jsonb,
        ${data.note},${actor.userId},now())`;
  await tx`insert into bridge_legal_cases(title_id,status,evidence,reviewed_by,reviewed_at)
    values (${data.titleId},${data.decision === "APPROVE" ? "APPROVED" : "REJECTED"},
      ${JSON.stringify([{ grantId: data.grantId, legalReviewerUserId: legalReview?.reviewer_user_id ?? null,
        superAdminFinalApproval: true, note: data.note }])}::jsonb,${actor.userId},now())`;
  if (data.decision === "APPROVE")
    await tx`update bridge_rights_grants set status='VALID' where id=${data.grantId}`;
  else
    await tx`update bridge_rights_grants set status='REVOKED' where id=${data.grantId}`;
  if (data.decision === "APPROVE")
    await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},updated_at=now()
      where rights_grant_id=${data.grantId} and status='OWNER_ACCEPTED'`;
  const next = data.decision === "APPROVE" ? "LICENSING_READY" : "PREPARING";
  await tx`update bridge_titles set status=${next},updated_at=now() where id=${data.titleId}`;
  await tx`insert into bridge_title_events(title_id,from_status,to_status,actor_user_id,note)
    values (${data.titleId},${title.status},${next},${actor.userId},${data.note})`;
  await audit(tx,actor.userId,data.titleId,`workflow.super_admin.${data.decision.toLowerCase()}`,
    { grantId: data.grantId, legalReviewerUserId: legalReview?.reviewer_user_id ?? null });
  return { status: next };
}


        and (d.owner_user_id=${title.owner_user_id} or exists (
          select 1 from bridge_titles t where t.id=${data.titleId}
            and t.owner_account_type='studio' and d.owner_organization_id=t.owner_organization_id))
      `;
    const agreementDocument = docs.find((doc) =>
      doc.id === agreementEvidence.documentId &&
      ["FINISHED_FILM_AGREEMENT","DISTRIBUTION_AGREEMENT"].includes(doc.document_type) &&
      ["FINISHED_FILM_AGREEMENT","DISTRIBUTION_AGREEMENT"].includes(doc.evidence_type));
    const ownershipDocument = docs.find((doc) =>
      doc.id === ownershipEvidence.documentId &&
      doc.document_type === "OWNERSHIP_CHAIN_OF_TITLE" &&
      doc.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
    if (!agreementDocument?.checksum_sha256 || !ownershipDocument?.checksum_sha256 ||
        !agreementDocument.verified_at || !ownershipDocument.verified_at)
      throw new Error("The executed agreement and ownership chain must remain verified and title-linked");

    const agreementSnapshot = {
      titleId: license.title_id,
      titleName: grantTerms.title_name,
      licenseId: license.id,
      agreementVersion: license.agreement_version,
      scope: "DIGITAL_DISTRIBUTION",
      exclusivity: "NON_EXCLUSIVE",
      territories: grantTerms.territories,
      languages: grantTerms.languages,
      media: grantTerms.media,
      effectiveAt: license.effective_at,
      expiresAt: license.expires_at,
      rightsOwnerSharePct: terms.rightsOwnerSharePct,
      distributorSharePct: terms.distributorSharePct,
      exploitationModel: terms.exploitationModel,
      documents: {
        executedAgreement: { documentId: agreementDocument.id, checksumSha256: agreementDocument.checksum_sha256 },
        ownershipChain: { documentId: ownershipDocument.id, checksumSha256: ownershipDocument.checksum_sha256 },
      },
    };
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(agreementSnapshot)),
    );
    const currentAcceptanceHash = Array.from(new Uint8Array(digest),
      (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (currentAcceptanceHash !== acceptance.agreement_sha256)
      throw new Error("The title licence or documents changed after owner acceptance; obtain fresh acceptance");
  }

    if (data.decision === "APPROVE")
    await tx`insert into bridge_founder_rights_approvals(title_id,grant_id,approval_gate,scope_snapshot,note,approved_by,approved_at)
      values (${data.titleId},${data.grantId},'LEGAL_SCOPE',
        ${JSON.stringify({ territories: grant.territories, languages: grant.languages, media: grant.media, evidence: grant.evidence })}::jsonb,
        ${data.note},${actor.userId},now())`;
  await tx`insert into bridge_legal_cases(title_id,status,evidence,reviewed_by,reviewed_at)
    values (${data.titleId},${data.decision === "APPROVE" ? "APPROVED" : "REJECTED"},
      ${JSON.stringify([{ grantId: data.grantId, legalReviewerUserId: legalReview?.reviewer_user_id ?? null,
        superAdminFinalApproval: true, note: data.note }])}::jsonb,${actor.userId},now())`;
  if (data.decision === "APPROVE")
    await tx`update bridge_rights_grants set status='VALID' where id=${data.grantId}`;
  else
    await tx`update bridge_rights_grants set status='REVOKED' where id=${data.grantId}`;
  if (data.decision === "APPROVE")
    await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},updated_at=now()
      where rights_grant_id=${data.grantId} and status='OWNER_ACCEPTED'`;
  const next = data.decision === "APPROVE" ? "LICENSING_READY" : "PREPARING";
  await tx`update bridge_titles set status=${next},updated_at=now() where id=${data.titleId}`;
  await tx`insert into bridge_title_events(title_id,from_status,to_status,actor_user_id,note)
    values (${data.titleId},${title.status},${next},${actor.userId},${data.note})`;
  await audit(tx,actor.userId,data.titleId,`workflow.super_admin.${data.decision.toLowerCase()}`,
    { grantId: data.grantId, legalReviewerUserId: legalReview?.reviewer_user_id ?? null });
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
    const ownerProfile = canReadLegal ? await sql<{
      display_name: string;
      organization_name: string | null;
      account_type: string;
    }>`select display_name,organization_name,account_type
      from bridge_profiles where user_id=${title.ownerUserId} limit 1` : [];

    // Do not query restricted data for actors without the corresponding
    // permission; response-field redaction after retrieval is insufficient.
    // Title licence proposals are visible only to their owner or authorized rights reviewers.
    const licenses = (canReadLegal || (!actor.internalRole && (actor.accountType === "studio" || actor.accountType === "independent_creator")))
      ? await sql<{
          id: string; rights_grant_id: string; status: string; scope: string; exclusivity: string;
          revenue_share_percent: number; term_years: number; effective_at: string | Date;
          expires_at: string | Date; owner_accepted_at: string | Date | null; agreement_version: string;
        }>`select id,rights_grant_id,status,scope,exclusivity,revenue_share_percent,term_years,
          effective_at,expires_at,owner_accepted_at,agreement_version
          from bridge_title_licenses
          where title_id=${data.titleId} and (
            owner_user_id=${actor.userId} or ${canReadLegal}
          )
          order by created_at desc limit 10`
      : [];

    const ownerLicenses = !actor.internalRole && title.ownerUserId === actor.userId
      ? await sql<{
          id: string; rights_grant_id: string; status: string; scope: string; exclusivity: string;
          revenue_share_percent: number; term_years: number; effective_at: string | Date;
          expires_at: string | Date; owner_accepted_at: string | Date | null; agreement_version: string;
        }>`select id,rights_grant_id,status,scope,exclusivity,revenue_share_percent,term_years,
          effective_at,expires_at,owner_accepted_at,agreement_version
          from bridge_title_licenses where title_id=${data.titleId} and owner_user_id=${actor.userId}
          order by created_at desc limit 10`
      : [];

    const grants = canReadLegal ? await sql<{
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
        declarationReference?: string;
        verificationStatus?: string;
        type?: string;
        scope?: string;
        note?: string;
        source?: string;
        declarant?: string;
        recorded_at?: string;
        commercialTerms?: { rightsOwnerSharePct: number; distributorSharePct: number; exploitationModel?: string; agreementVersion?: string };
      }>;
    }>`select id,status,territories,languages,media,window_start,window_end,exclusivity,evidence from bridge_rights_grants where title_id=${data.titleId} order by created_at desc` : [];

    const documents = canReadLegal ? await sql<{
      document_id: string;
      evidence_type: string;
      document_type: string;
      file_name: string;
      status: string;
      verified_at: string | Date | null;
      revoked_at: string | Date | null;
      checksum_sha256: string | null;
      legal_review_decision: string | null;
      legal_reviewed_at: string | Date | null;
    }>`select dl.document_id,dl.evidence_type,d.document_type,d.file_name,d.status,
        d.verified_at,d.revoked_at,null::text as checksum_sha256,
        latest.decision as legal_review_decision,latest.reviewed_at as legal_reviewed_at
      from bridge_title_document_links dl
      join bridge_creator_documents d on d.id=dl.document_id
      left join lateral (
        select decision,reviewed_at from bridge_legal_evidence_reviews
        where title_id=dl.title_id and document_id=dl.document_id
        order by reviewed_at desc limit 1
      ) latest on true
      where dl.title_id=${data.titleId}
      order by dl.created_at desc` : [];

    const qcFindings = canReadQc ? await sql<{
      status: string;
      reviewed_at: string | Date;
      reviewer_findings: Array<{
        note: string;
        masterKey: string | null;
        posterKey: string | null;
      }>;
    }>`select status,reviewed_at,reviewer_findings from bridge_qc_cases where title_id=${data.titleId} order by created_at desc limit 1` : [];

    // Ordinary title readers may see the QC state, never reviewer findings,
    // reviewer identity or internal review timestamps.
    const qcStatus = canReadQc ? [] : await sql<{ status: string }>`select status from bridge_qc_cases where title_id=${data.titleId} order by created_at desc limit 1`;

    const legal = canReadLegal ? await sql<{
      status: string;
      reviewed_at: string | Date;
    }>`select status,reviewed_at from bridge_legal_cases where title_id=${data.titleId} order by created_at desc limit 1` : [];

    return {
      owner: ownerProfile[0] ?? null,
      licenses: (canReadLegal ? licenses : ownerLicenses).map((row) => ({
        ...row,
        effective_at: safeIsoDate(row.effective_at),
        expires_at: safeIsoDate(row.expires_at),
        owner_accepted_at: row.owner_accepted_at ? safeIsoDate(row.owner_accepted_at) : null,
      })),
      grants: grants.map((g) => ({
        ...g,
        window_start: safeIsoDate(g.window_start),
        window_end: safeIsoDate(g.window_end),
      })),
      documents: documents.map((document) => ({
        ...document,
        verified_at: document.verified_at ? safeIsoDate(document.verified_at) : null,
        revoked_at: document.revoked_at ? safeIsoDate(document.revoked_at) : null,
        legal_reviewed_at: document.legal_reviewed_at ? safeIsoDate(document.legal_reviewed_at) : null,
      })),
      qc: canReadQc && qcFindings[0]
        ? { ...qcFindings[0], reviewed_at: new Date(qcFindings[0].reviewed_at).toISOString() }
        : qcStatus[0] ? { status: qcStatus[0].status, reviewer_findings: [] } : null,
      legal: canReadLegal && legal[0]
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
      evidence: Array<{ commercialTerms?: { rightsOwnerSharePct: number; distributorSharePct: number } }>;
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
        const terms = candidates.length === 1
          ? candidates[0].evidence?.find((entry) => entry.commercialTerms)?.commercialTerms
          : null;
        const ownerShare = terms?.rightsOwnerSharePct;
        const loopShare = terms?.distributorSharePct;
        const validSplit =
          typeof ownerShare === "number" &&
          typeof loopShare === "number" &&
          Number.isInteger(ownerShare) &&
          Number.isInteger(loopShare) &&
          ownerShare >= 0 &&
          loopShare >= 0 &&
          ownerShare + loopShare === 100;
        return {
          ...receipt,
          grossProducerSharePaise:
            receipt.amountPaise !== null && validSplit
              ? producerSharePaise(receipt.amountPaise, ownerShare)
              : null,
          grossLoopCommissionPaise:
            receipt.amountPaise !== null && validSplit
              ? producerSharePaise(receipt.amountPaise, loopShare)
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
