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
} as const;

async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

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
    throw new Error("The digital Loop licence flow is only available for finished-film submissions");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("Licence window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The current Loop TVOD destination supports non-exclusive licences only");
  if (data.languages.length !== 1 ||
      data.languages[0].trim().toUpperCase() !== title.language.trim().toUpperCase())
    throw new Error("Licence language must match the title's recorded language. Dubbing/version scope requires verified title-specific legal evidence.");

  const documents = await tx<{
    id: string;
    document_type: string;
    file_name: string;
    evidence_type: string;
    checksum_sha256: string | null;
    verified_at: string | Date | null;
  }>`select d.id,d.document_type,d.file_name,dl.evidence_type,d.checksum_sha256,d.verified_at
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${data.titleId}
      and d.id=any(${[data.agreementReference, data.ownershipReference]}::text[])
      and d.status='VERIFIED' and d.revoked_at is null
      and d.verified_at is not null
      and d.checksum_sha256 ~ '^[0-9a-f]{64}$'
      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) =>
    document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) =>
    document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" &&
    document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument?.checksum_sha256 || !ownershipDocument?.checksum_sha256 ||
      !/^[0-9a-f]{64}$/.test(agreementDocument.checksum_sha256) ||
      !/^[0-9a-f]{64}$/.test(ownershipDocument.checksum_sha256) ||
      !agreementDocument.verified_at || !ownershipDocument.verified_at)
    throw new Error("Select verified, title-linked executed agreement and ownership documents with SHA-256 checksums");

  const existing = await tx<{ exists: boolean }>`select exists(
    select 1 from bridge_title_licenses
    where title_id=${data.titleId}
      and status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED','APPROVED','AUTHORIZED','SUSPENDED')
  ) as exists`;
  if (existing[0]?.exists)
    throw new Error("An active or pending title licence already exists. Review the existing record instead of creating a duplicate.");

  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");

  const agreementVersion = `bridge-loop-tvod-${start.toISOString().slice(0,10)}-${end.toISOString().slice(0,10)}-${Math.round(data.rightsOwnerSharePct*100)}-${Math.round(data.distributorSharePct*100)}`;
  const evidence = [
    {
      type: "EXECUTED_DISTRIBUTION_AGREEMENT",
      documentId: agreementDocument.id,
      agreementReference: agreementDocument.id,
      fileName: agreementDocument.file_name,
      checksumSha256: agreementDocument.checksum_sha256,
      verifiedAt: agreementDocument.verified_at,
      verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
      source: "bridge_creator_documents",
      recorded_at: new Date().toISOString(),
    },
    {
      type: "OWNERSHIP_CHAIN_OF_TITLE",
      documentId: ownershipDocument.id,
      ownershipReference: ownershipDocument.id,
      fileName: ownershipDocument.file_name,
      checksumSha256: ownershipDocument.checksum_sha256,
      verifiedAt: ownershipDocument.verified_at,
      verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
      source: "bridge_creator_documents",
      recorded_at: new Date().toISOString(),
    },
    {
      commercialTerms: {
        rightsOwnerSharePct: data.rightsOwnerSharePct,
        distributorSharePct: data.distributorSharePct,
        exploitationModel: "TVOD",
        agreementVersion,
      },
      ownerAcceptanceRequired: true,
    },
  ];
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify(evidence)}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,requested_rights_model,requested_term_type,
    requested_third_party_distribution_policy,rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${agreementVersion},${actor.userId},'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share. Review and accept only if authorized to bind the owner. Legal review, Super Admin approval and Loop publication remain separate gates.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, agreementVersion,
    agreementDocumentId: agreementDocument.id,
    ownershipDocumentId: ownershipDocument.id,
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
  agreementVersion: z.string().trim().min(1).max(120),
  authorityConfirmed: z.literal(true),
  agreementAccepted: z.literal(true),
});

export async function acceptDigitalLicense(tx: Sql, actor: Actor, data: z.infer<typeof acceptLicenseInput>) {
  data = acceptLicenseInput.parse(data);
  const [lic] = await tx<{ id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string }>`select id,title_id,owner_user_id,status,agreement_version
    from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE")
    throw new Error("Licence is not awaiting owner acceptance");

  const [snapshot] = await tx<{
    revenue_share_percent: number; scope: string; exclusivity: string;
    evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>;
    title_name: string; territories: string[]; languages: string[]; media: string[];
    effective_at: string | Date; expires_at: string | Date;
  }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,
      g.territories,g.languages,g.media,t.name as title_name
    from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
    join bridge_titles t on t.id=l.title_id
    where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");

  const agreementEvidence = snapshot.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId);
  const ownershipEvidence = snapshot.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId);
  if (!agreementEvidence?.documentId || !ownershipEvidence?.documentId)
    throw new Error("Owner acceptance requires the title-linked executed agreement and ownership evidence");

  const verifiedDocuments = await tx<{
    id: string; document_type: string; evidence_type: string;
    checksum_sha256: string | null; verified_at: string | Date | null;
  }>`select d.id,d.document_type,dl.evidence_type,d.checksum_sha256,d.verified_at
    from bridge_creator_documents d join bridge_title_document_links dl on dl.document_id=d.id
    join bridge_titles t on t.id=dl.title_id
    where dl.title_id=${lic.title_id} and t.owner_user_id=${lic.owner_user_id}
      and d.id=any(${[agreementEvidence.documentId,ownershipEvidence.documentId]}::text[])
      and d.status='VERIFIED' and d.revoked_at is null
      and d.verified_at is not null and d.checksum_sha256 ~ '^[0-9a-f]{64}$'
      and (d.owner_user_id=t.owner_user_id or
        (t.owner_account_type='studio' and d.owner_organization_id=t.owner_organization_id))`;
  const agreementDocument = verifiedDocuments.find((document) =>
    document.id === agreementEvidence.documentId &&
    ["FINISHED_FILM_AGREEMENT","DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT","DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = verifiedDocuments.find((document) =>
    document.id === ownershipEvidence.documentId &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" &&
    document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument?.checksum_sha256 || !ownershipDocument?.checksum_sha256 ||
      !agreementDocument.verified_at || !ownershipDocument.verified_at)
    throw new Error("Owner acceptance requires currently verified title-linked documents and SHA-256 checksums");

  const agreementSnapshot = {
    titleId: lic.title_id,
    titleName: snapshot.title_name,
    licenseId: lic.id,
    agreementVersion: lic.agreement_version,
    scope: snapshot.scope,
    exclusivity: snapshot.exclusivity,
    territories: snapshot.territories,
    languages: snapshot.languages,
    media: snapshot.media,
    effectiveAt: snapshot.effective_at,
    expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct,
    distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
    documents: {
      executedAgreement: { documentId: agreementDocument.id, checksumSha256: agreementDocument.checksum_sha256 },
      ownershipChain: { documentId: ownershipDocument.id, checksumSha256: ownershipDocument.checksum_sha256 },
    },
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  const existingAcceptances=await tx<{id:string}>`select id from bridge_title_license_acceptances where license_id=${lic.id} for update`;
  if(existingAcceptances.length) throw new Error("An immutable owner-acceptance record already exists; a changed proposal requires a new version and separate acceptance");
  await tx`insert into bridge_title_license_acceptances(
    license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,
    authority_confirmed,agreement_accepted,accepted_at
  ) values (
    ${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
    ${JSON.stringify(agreementSnapshot)}::jsonb,true,true,now()
  )`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now()
    where id=${lic.id} and status='PENDING_OWNER_ACCEPTANCE'`;
  await notifyTitleOwner(tx, {
    titleId: lic.title_id,
    eventKey: `title-license:${lic.id}:owner-accepted`,
    category: "LICENSING",
    title: "Licence acceptance recorded",
    message: "Your exact title-specific agreement acceptance is recorded. Independent Legal review, separate Super Admin approval and Loop publication checks remain mandatory.",
    targetPath: `/title/${lic.title_id}?tab=licensing`,
  });
  await audit(tx, actor.userId, lic.title_id, "license.owner_accepted", {
    licenseId: lic.id, agreementVersion: lic.agreement_version, agreementSha256,
  });
  return { status: "OWNER_ACCEPTED" as const };
}

export const acceptBridgeDigitalLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(acceptLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.emailVerified) throw new Error("Only the verified registered title owner may accept this licence");
    return (await getSql()).transaction((tx) => acceptDigitalLicense(tx, actor, data));
  });

const approveLicenseInput = z.object({
  licenseId: z.string().uuid(),
  note: z.string().trim().min(8).max(2000),
});

export async function approveDigitalLicense(tx: Sql, actor: Actor, data: z.infer<typeof approveLicenseInput>) {
  // Legacy single-step approval is intentionally disabled. The current workflow
  // requires assigned independent Legal review followed by a separate Super Admin.
  data = approveLicenseInput.parse(data);
  void tx;
  void actor;
  throw new Error("Single-step licence approval is disabled. Use assigned independent Legal review and separate Super Admin final approval.");
}

export const approveBridgeDigitalLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(approveLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => approveDigitalLicense(tx, actor, data));
  });
const approvalInput = z.object({
  licenseId: z.string().uuid(),
  note: z.string().trim().min(8).max(2000),
});

export async function reviewLicenseEvidence(
  tx: Sql,
  actor: Actor,
  input: {
    titleId: string;
    licenseId: string;
    documentId: string;
    decision: "APPROVE" | "REJECT";
    reason: string;
  },
) {
  if (actor.internalRole !== "legal_reviewer" || !actor.emailVerified) {
    throw new Error("Only an assigned, verified Legal Reviewer may review title evidence");
  }
  const reason = input.reason.trim();
  if (reason.length < 8) throw new Error("A specific Legal review reason is required");

  const [license] = await tx<{
    id: string; title_id: string; status: string; owner_user_id: string; rights_grant_id: string;
  }>`select id,title_id,status,owner_user_id,rights_grant_id
    from bridge_title_licenses where id=${input.licenseId} and title_id=${input.titleId} for update`;
  if (!license || license.status !== "OWNER_ACCEPTED") {
    throw new Error("The exact owner-accepted title licence is required before Legal review");
  }
  if (license.owner_user_id === actor.userId) {
    throw new Error("The title owner cannot act as its independent Legal Reviewer");
  }

  const [assignment] = await tx<{ id: string }>`select id
    from bridge_title_legal_reviewer_assignments
    where title_id=${input.titleId}
      and reviewer_user_id=${actor.userId}
      and reviewer_role='LEGAL'
      and status='ACTIVE'
      and revoked_at is null
    order by assigned_at desc limit 1 for update`;
  if (!assignment) throw new Error("No active independent Legal Reviewer assignment exists for this title");

  const [grant] = await tx<{
    id: string; status: string; languages: string[]; territories: string[];
    media: string[]; window_start: string | Date | null; window_end: string | Date | null;
    evidence: Array<Record<string, unknown>>;
  }>`select id,status,languages,territories,media,window_start,window_end,evidence
    from bridge_rights_grants where id=${license.rights_grant_id} and title_id=${input.titleId} for update`;
  if (!grant || grant.status !== "DRAFT") {
    throw new Error("The licence must reference its unchanged DRAFT rights grant");
  }

  const [title] = await tx<{ language: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null }>`select language,owner_user_id,owner_account_type,owner_organization_id
    from bridge_titles where id=${input.titleId} for update`;
  if (!title) throw new Error("Title not found");

  const [document] = await tx<{
    id: string; document_type: string; status: string; revoked_at: string | Date | null;
    checksum_sha256: string | null; verified_at: string | Date | null; owner_user_id: string;
    owner_organization_id: string | null;
  }>`select d.id,d.document_type,d.status,d.revoked_at,d.checksum_sha256,d.verified_at,d.owner_user_id,d.owner_organization_id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${input.titleId} and d.id=${input.documentId}
    limit 1`;
  if (!document || document.status !== "VERIFIED" || document.revoked_at ||
      !document.verified_at || !document.checksum_sha256 ||
      !/^[0-9a-f]{64}$/.test(document.checksum_sha256)) {
    throw new Error("The title-linked document must be verified, unrevoked and have a SHA-256 checksum");
  }
  if (document.owner_user_id !== title.owner_user_id &&
      !(title.owner_account_type === "studio" && document.owner_organization_id === title.owner_organization_id)) {
    throw new Error("Evidence document is not owned by the title owner");
  }

  const validType = document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" ||
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type);
  if (!validType) throw new Error("This document type is not accepted as rights evidence");

  const prior = await tx<{ id: string; reviewer_user_id: string }>`select id,reviewer_user_id
    from bridge_legal_evidence_reviews
    where title_id=${input.titleId} and document_id=${input.documentId}
    order by reviewed_at desc limit 1`;
  if (prior[0]?.reviewer_user_id === actor.userId) {
    throw new Error("This reviewer has already recorded a decision for this document");
  }

  await tx`insert into bridge_legal_evidence_reviews(
      title_id,source_kind,document_id,decision,reason,reviewer_user_id,reviewer_role,reviewed_at
    ) values (
       ${input.titleId},'creator_document',${input.documentId},
       ${input.decision === "APPROVE" ? "ACCEPTED_AS_EVIDENCE" : "REJECTED_AS_EVIDENCE"},
      ${reason},${actor.userId},'LEGAL',now()
    )`;
  await audit(tx,actor.userId,input.titleId,"legal.evidence_reviewed",{
    licenseId:license.id,grantId:grant.id,documentId:document.id,
    decision:input.decision,documentChecksumSha256:document.checksum_sha256,
  });
  return {documentId:document.id,decision:input.decision};
}

export const reviewLicenseEvidenceAction = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId:z.string().min(8),licenseId:z.string().uuid(),documentId:z.string().min(8),
    decision:z.enum(["APPROVE","REJECT"]),reason:z.string().trim().min(8).max(2000),
  }))
  .handler(async ({context,data})=>{
    const actor=await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx)=>reviewLicenseEvidence(tx,actor,data));
  });

export async function assignLegalReviewer(
  tx: Sql,
  actor: Actor,
  input: {titleId:string; reviewerUserId:string; reason:string},
) {
  if (actor.internalRole !== "super_admin" || !actor.emailVerified) {
    throw new Error("Only a verified Super Admin may assign an independent Legal Reviewer");
  }
  const reason=input.reason.trim();
  if (reason.length<8) throw new Error("An assignment reason is required");
  const [title]=await tx<{owner_user_id:string;status:string}>`select owner_user_id,status from bridge_titles where id=${input.titleId} for update`;
  if (!title) throw new Error("Title not found");
  if (title.owner_user_id===input.reviewerUserId || title.owner_user_id===actor.userId || actor.userId===input.reviewerUserId) {
    throw new Error("The owner and assigning Super Admin cannot be the independent Legal Reviewer");
  }
  const [reviewer]=await tx<{user_id:string;internal_role:string;email_verified:boolean}>`select user_id,internal_role,email_verified from bridge_profiles where user_id=${input.reviewerUserId} limit 1`;
  if (!reviewer || reviewer.internal_role!=="legal_reviewer" || !reviewer.email_verified) {
    throw new Error("Select a separate, verified Legal Reviewer account");
  }
  await tx`update bridge_title_legal_reviewer_assignments
    set status='REVOKED',revoked_at=now(),revoked_by=${actor.userId},revoke_reason='Superseded by a new assignment'
    where title_id=${input.titleId} and status='ACTIVE' and revoked_at is null`;
  const [assignment]=await tx<{id:string}>`insert into bridge_title_legal_reviewer_assignments(
    title_id,reviewer_user_id,assigned_by,reason,status,reviewer_role,assigned_at
  ) values (${input.titleId},${input.reviewerUserId},${actor.userId},${reason},'ACTIVE','LEGAL',now())
  returning id`;
  await audit(tx,actor.userId,input.titleId,"legal.reviewer_assigned",{
    assignmentId:assignment.id,reviewerUserId:input.reviewerUserId,
  });
  return {assignmentId:assignment.id};
}

export const assignLegalReviewerAction=createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(z.object({titleId:z.string().min(8),reviewerUserId:z.string().min(8),reason:z.string().trim().min(8).max(2000)}))
  .handler(async({context,data})=>{
    const actor=await requireVerifiedActor(context.userId);
    return (await getSql()).transaction(tx=>assignLegalReviewer(tx,actor,data));
  });

async function sha256OfAcceptanceSnapshot(value: unknown): Promise<string> {
  return sha256Hex(JSON.stringify(value));
}

export async function approveDigitalLicense(
  tx: Sql,
  actor: Actor,
  data: z.infer<typeof approvalInput>,
) {
  data=approvalInput.parse(data);
  if(actor.internalRole!=="super_admin" || !actor.emailVerified) {
    throw new Error("Only a verified Super Admin may give final title-licence approval");
  }
  const [license]=await tx<{
    id:string;title_id:string;owner_user_id:string;rights_grant_id:string;status:string;
    agreement_version:string;scope:string;exclusivity:string;revenue_share_percent:number;
    rights_owner_share_percent:number;distributor_share_percent:number;effective_at:string|Date;expires_at:string|Date;
  }>`select id,title_id,owner_user_id,rights_grant_id,status,agreement_version,scope,exclusivity,
      revenue_share_percent,rights_owner_share_percent,distributor_share_percent,effective_at,expires_at
    from bridge_title_licenses where id=${data.licenseId} for update`;
  if(!license || license.status!=="OWNER_ACCEPTED") throw new Error("Only an owner-accepted licence can receive final approval");
  if(license.owner_user_id===actor.userId) throw new Error("The title owner cannot give final Super Admin approval");
  const [assignment]=await tx<{id:string;reviewer_user_id:string}>`select id,reviewer_user_id
    from bridge_title_legal_reviewer_assignments
    where title_id=${license.title_id} and status='ACTIVE' and revoked_at is null
      and reviewer_role='LEGAL'
    order by assigned_at desc limit 1 for update`;
  if(!assignment) throw new Error("An active independent Legal Reviewer assignment is required");
  if(assignment.reviewer_user_id===actor.userId || assignment.reviewer_user_id===license.owner_user_id) {
    throw new Error("The final Super Admin must be separate from the owner and independent Legal Reviewer");
  }
  const [grant]=await tx<{
    id:string;status:string;territories:string[];languages:string[];media:string[];
    window_start:string|Date|null;window_end:string|Date|null;
    evidence:Array<Record<string,unknown>>;
  }>`select id,status,territories,languages,media,window_start,window_end,evidence
    from bridge_rights_grants where id=${license.rights_grant_id} and title_id=${license.title_id} for update`;
  if(!grant || grant.status!=="DRAFT") throw new Error("Rights grant must remain DRAFT until this approval is complete");
  if(!grant.window_start || !grant.window_end ||
     new Date(grant.window_start).getTime()<=0 ||
     new Date(grant.window_start).getTime()>Date.now() ||
     new Date(grant.window_end).getTime()<=Date.now()) {
    throw new Error("Rights grant must have an active, explicit rights window");
  }
  const [title]=await tx<{language:string;status:string;owner_user_id:string;owner_account_type:string;owner_organization_id:string|null}>`select language,status,owner_user_id,owner_account_type,owner_organization_id from bridge_titles where id=${license.title_id} for update`;
  if(!title || title.status!=="RIGHTS_REVIEW" || title.owner_user_id!==license.owner_user_id) {
    throw new Error("Title identity and RIGHTS_REVIEW lifecycle must remain consistent");
  }
  if(!grant.languages.includes(title.language)) throw new Error("Approved rights language must match the canonical title language");
  if(grant.media.length===0 || !grant.media.includes("CRAYONS_LOOP") || !grant.media.includes("TVOD")) {
    throw new Error("Grant must explicitly include Crayons Loop TVOD exploitation");
  }
  if(license.scope!=="DIGITAL_DISTRIBUTION" || license.exclusivity!=="NON_EXCLUSIVE" ||
     !Number.isInteger(Number(license.rights_owner_share_percent)) ||
     !Number.isInteger(Number(license.distributor_share_percent)) ||
     Number(license.rights_owner_share_percent)+Number(license.distributor_share_percent)!==100 ||
     Number(license.revenue_share_percent)!==Number(license.rights_owner_share_percent)) {
    throw new Error("Recorded negotiated TVOD terms are inconsistent or do not total 100%");
  }
  if(new Date(license.expires_at).getTime()<=Date.now() ||
     new Date(license.effective_at).getTime()>Date.now()) {
    throw new Error("Licence must be currently effective and not expired");
  }

  const [acceptance]=await tx<{
    agreement_version:string;agreement_sha256:string;agreement_snapshot:Record<string,unknown>;
    authority_confirmed:boolean;agreement_accepted:boolean;
  }>`select agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted
    from bridge_title_license_acceptances
    where license_id=${license.id} and title_id=${license.title_id} and owner_user_id=${license.owner_user_id}
    order by accepted_at desc limit 1 for update`;
  if(!acceptance || !acceptance.authority_confirmed || !acceptance.agreement_accepted ||
     acceptance.agreement_version!==license.agreement_version ||
     !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256)) {
    throw new Error("A verified owner acceptance of the exact agreement version is required");
  }

  const snapshot=(acceptance.agreement_snapshot ?? {}) as Record<string,any>;
  if(snapshot.titleId!==license.title_id || snapshot.licenseId!==license.id ||
     snapshot.agreementVersion!==license.agreement_version ||
     snapshot.scope!==license.scope || snapshot.exclusivity!==license.exclusivity ||
     JSON.stringify(snapshot.territories)!==JSON.stringify(grant.territories) ||
     JSON.stringify(snapshot.languages)!==JSON.stringify(grant.languages) ||
     JSON.stringify(snapshot.media)!==JSON.stringify(grant.media) ||
     Number(snapshot.rightsOwnerSharePct)!==Number(license.rights_owner_share_percent) ||
     Number(snapshot.distributorSharePct)!==Number(license.distributor_share_percent) ||
     snapshot.exploitationModel!=="TVOD") {
    throw new Error("The saved owner-acceptance snapshot no longer matches the current licence and rights grant");
  }

  const agreementDocumentId=(snapshot.documents as any)?.executedAgreement?.documentId;
  const ownershipDocumentId=(snapshot.documents as any)?.ownershipChain?.documentId;
  const documentIds=[agreementDocumentId,ownershipDocumentId].filter((v)=>typeof v==="string");
  if(documentIds.length!==2) throw new Error("Both executed-agreement and ownership documents are required");

  const currentDocuments=await tx<{
    id:string;document_type:string;status:string;revoked_at:string|Date|null;
    checksum_sha256:string|null;verified_at:string|Date|null;
    owner_user_id:string;owner_organization_id:string|null;
  }>`select d.id,d.document_type,d.status,d.revoked_at,d.checksum_sha256,d.verified_at,d.owner_user_id,d.owner_organization_id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    join bridge_titles t on t.id=dl.title_id
    where dl.title_id=${license.title_id} and d.id=any(${documentIds}::text[])`;
  for(const id of documentIds) {
    const doc=currentDocuments.find(x=>x.id===id);
    if(!doc || doc.status!=="VERIFIED" || doc.revoked_at || !doc.verified_at ||
       !doc.checksum_sha256 || !/^[0-9a-f]{64}$/.test(doc.checksum_sha256) ||
       (doc.owner_user_id!==title.owner_user_id &&
        !(title.owner_account_type==="studio" && doc.owner_organization_id===title.owner_organization_id))) {
      throw new Error("Executed agreement or ownership document is no longer verified, owned or title-linked");
    }
  }
  const signedAgreement=(snapshot.documents as any)?.executedAgreement?.checksumSha256;
  const signedOwnership=(snapshot.documents as any)?.ownershipChain?.checksumSha256;
  if(currentDocuments.find(x=>x.id===agreementDocumentId)?.checksum_sha256!==signedAgreement ||
     currentDocuments.find(x=>x.id===ownershipDocumentId)?.checksum_sha256!==signedOwnership) {
    throw new Error("Owner acceptance document checksums changed after acceptance; new acceptance is required");
  }
  const recomputed=await sha256OfAcceptanceSnapshot(snapshot);
  if(recomputed!==acceptance.agreement_sha256) {
    throw new Error("Owner acceptance SHA-256 does not match the stored agreement snapshot");
  }

  const approvals=await tx<{document_id:string;decision:string;reviewer_user_id:string;reviewer_role:string}>`select distinct on(document_id) document_id,decision,reviewer_user_id,reviewer_role
    from bridge_legal_evidence_reviews
    where title_id=${license.title_id}
    order by document_id,reviewed_at desc`;
  for(const id of documentIds) {
    const review=approvals.find(r=>r.document_id===id);
    if(!review || review.decision!=="APPROVED" || review.reviewer_role!=="LEGAL" ||
       review.reviewer_user_id!==assignment.reviewer_user_id ||
       review.reviewer_user_id===actor.userId || review.reviewer_user_id===license.owner_user_id) {
      throw new Error("Both title-specific evidence documents require approval by the currently assigned independent Legal Reviewer");
    }
  }

  const [superProfile]=await tx<{internal_role:string;email_verified:boolean}>`select internal_role,email_verified from bridge_profiles where user_id=${actor.userId} limit 1`;
  if(!superProfile || superProfile.internal_role!=="super_admin" || !superProfile.email_verified) {
    throw new Error("Super Admin authority could not be re-verified from the canonical Bridge profile");
  }

  await tx`update bridge_rights_grants set status='VALID'
    where id=${grant.id} and title_id=${license.title_id} and status='DRAFT'`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},updated_at=now()
    where id=${license.id} and status='OWNER_ACCEPTED'`;
  await tx`update bridge_titles set status='LICENSING_READY',updated_at=now()
    where id=${license.title_id} and status='RIGHTS_REVIEW'`;
  await tx`insert into bridge_title_events(title_id,from_status,to_status,actor_user_id,note)
    values (${license.title_id},'RIGHTS_REVIEW','LICENSING_READY',${actor.userId},${data.note})`;
  await audit(tx,actor.userId,license.title_id,"license.super_admin_approved",{
    licenseId:license.id,grantId:grant.id,reviewerUserId:assignment.reviewer_user_id,
    agreementVersion:license.agreement_version,acceptanceSha256:acceptance.agreement_sha256,
  });
  return {status:"APPROVED" as const};
}

export const approveBridgeDigitalLicense = createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(approvalInput)
  .handler(async({context,data})=>{
    const actor=await requireVerifiedActor(context.userId);
    return (await getSql()).transaction(tx=>approveDigitalLicense(tx,actor,data));
  });

export const getOwnTitleLicenses = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!["studio", "independent_creator"].includes(actor.accountType))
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[];
      title_name: string; commercial_terms: { rightsOwnerSharePct?: number; distributorSharePct?: number } | null;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,t.name as title_name,
      (select e->'commercialTerms' from jsonb_array_elements(coalesce(g.evidence,'[]'::jsonb)) e
       where e ? 'commercialTerms' limit 1) as commercial_terms
      from bridge_title_licenses l
      join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      effective_at: safeIsoDate(row.effective_at),
      expires_at: safeIsoDate(row.expires_at),
      owner_accepted_at: row.owner_accepted_at ? safeIsoDate(row.owner_accepted_at) : null,
      commercialTerms: row.commercial_terms,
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

