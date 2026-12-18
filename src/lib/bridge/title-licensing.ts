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

  agreementVersion: "bridge-digital-nonexclusive-tvod-v1",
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
  if (title.submission_type !== "finished_film")
    throw new Error("The fast digital licence template is only available for finished-film submissions");
  const documents = await tx<{ id: string; document_type: string; file_name: string; evidence_type: string; checksum_sha256: string | null; verified_at: string | Date | null }>`select d.id,d.document_type,d.file_name,dl.evidence_type,d.checksum_sha256,d.verified_at
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${data.titleId}
      and d.id=any(${[data.agreementReference, data.ownershipReference]}::text[])
      and d.status='VERIFIED' and d.revoked_at is null
      and d.verified_at is not null
      and d.checksum_sha256 ~ '^[0-9a-f]{64}
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) => document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) => document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument || !ownershipDocument ||
      !agreementDocument.checksum_sha256 || !ownershipDocument.checksum_sha256 ||
      !/^[0-9a-f]{64}$/.test(agreementDocument.checksum_sha256) ||
      !/^[0-9a-f]{64}$/.test(ownershipDocument.checksum_sha256) ||
      !agreementDocument.verified_at || !ownershipDocument.verified_at)
    throw new Error("Select verified, title-linked executed agreement and ownership documents with recorded SHA-256 checksums from the Creator Vault");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (Math.round((data.rightsOwnerSharePct + data.distributorSharePct) * 100) !== 10000)
    throw new Error("Title-specific revenue shares must total exactly 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        type: "EXECUTED_DISTRIBUTION_AGREEMENT",
        documentId: agreementDocument.id,
        agreementReference: agreementDocument.id,
        fileName: agreementDocument.file_name,
        checksumSha256: agreementDocument.checksum_sha256,
        verifiedAt: agreementDocument.verified_at,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        type: "OWNERSHIP_CHAIN_OF_TITLE",
        documentId: ownershipDocument.id,
        ownershipReference: ownershipDocument.id,
        fileName: ownershipDocument.file_name,
        checksumSha256: ownershipDocument.checksum_sha256,
        verifiedAt: ownershipDocument.verified_at,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the displayed agreement's Net Receipts definition and applicable adjustments. Review the title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge Legal approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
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
    checksum_sha256: string | null;
    verified_at: string | Date | null;
  }>`select d.id,d.document_type,d.file_name,d.checksum_sha256,d.verified_at
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where d.id=${data.documentId}
      and dl.title_id=${grant.title_id}
      and dl.evidence_type=any(${allowedTypes}::text[])
      and d.document_type=any(${allowedTypes}::text[])
      and d.status='VERIFIED' and d.revoked_at is null
      and d.verified_at is not null
      and d.checksum_sha256 ~ '^[0-9a-f]{64}
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )
    limit 1`;
  if (!document || !document.checksum_sha256 || !/^[0-9a-f]{64}$/.test(document.checksum_sha256) || !document.verified_at)
    throw new Error("A verified, title-linked document with a recorded SHA-256 checksum is required");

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
    checksumSha256: document.checksum_sha256,
    verifiedAt: document.verified_at,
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{
    revenue_share_percent: number; scope: string; exclusivity: string;
    evidence: Array<{
      type?: string; documentId?: string;
      commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string };
    }>;
    title_name: string; territories: string[]; languages: string[]; media: string[];
    effective_at: string; expires_at: string;
  }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name
    from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
    join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");

  const agreementEvidence = snapshot.evidence?.find((entry) =>
    entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId);
  const ownershipEvidence = snapshot.evidence?.find((entry) =>
    entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId);
  if (!agreementEvidence?.documentId || !ownershipEvidence?.documentId)
    throw new Error("Owner acceptance requires both title-linked evidence document references");

  const verifiedDocuments = await tx<{
    id: string; document_type: string; evidence_type: string;
    checksum_sha256: string | null; verified_at: string | Date | null;
  }>`select d.id,d.document_type,dl.evidence_type,d.checksum_sha256,d.verified_at
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    join bridge_titles t on t.id=dl.title_id
    where dl.title_id=${lic.title_id}
      and d.id=any(${[agreementEvidence.documentId, ownershipEvidence.documentId]}::text[])
      and d.status='VERIFIED' and d.revoked_at is null
      and d.verified_at is not null
      and d.checksum_sha256 ~ '^[0-9a-f]{64}
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string; owner_account_type: string; owner_organization_id: string | null;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name,t.owner_account_type,t.owner_organization_id
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const verifiedDocuments = await tx<{
    id: string; document_type: string; evidence_type: string;
    checksum_sha256: string | null; verified_at: string | Date | null;
  }>`select d.id,d.document_type,dl.evidence_type,d.checksum_sha256,d.verified_at
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id}
      and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and d.status='VERIFIED' and d.revoked_at is null
      and d.verified_at is not null
      and d.checksum_sha256 ~ '^[0-9a-f]{64}
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) => document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) => document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument || !ownershipDocument)
    throw new Error("Select a verified, title-linked executed distribution agreement and ownership document from the Creator Vault");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (Math.round((data.rightsOwnerSharePct + data.distributorSharePct) * 100) !== 10000)
    throw new Error("Title-specific revenue shares must total exactly 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        type: "EXECUTED_DISTRIBUTION_AGREEMENT",
        documentId: agreementDocument.id,
        agreementReference: agreementDocument.id,
        fileName: agreementDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        type: "OWNERSHIP_CHAIN_OF_TITLE",
        documentId: ownershipDocument.id,
        ownershipReference: ownershipDocument.id,
        fileName: ownershipDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the displayed agreement's Net Receipts definition and applicable adjustments. Review the title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge Legal approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) => document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) => document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument || !ownershipDocument)
    throw new Error("Select a verified, title-linked executed distribution agreement and ownership document from the Creator Vault");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (Math.round((data.rightsOwnerSharePct + data.distributorSharePct) * 100) !== 10000)
    throw new Error("Title-specific revenue shares must total exactly 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        type: "EXECUTED_DISTRIBUTION_AGREEMENT",
        documentId: agreementDocument.id,
        agreementReference: agreementDocument.id,
        fileName: agreementDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        type: "OWNERSHIP_CHAIN_OF_TITLE",
        documentId: ownershipDocument.id,
        ownershipReference: ownershipDocument.id,
        fileName: ownershipDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the displayed agreement's Net Receipts definition and applicable adjustments. Review the title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge Legal approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=t.owner_user_id
        or (t.owner_account_type='studio' and d.owner_organization_id=t.owner_organization_id)
      )`;
  const agreementDocument = verifiedDocuments.find((document) =>
    document.id === agreementEvidence.documentId &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = verifiedDocuments.find((document) =>
    document.id === ownershipEvidence.documentId &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" &&
    document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument?.checksum_sha256 || !ownershipDocument?.checksum_sha256 ||
      !/^[0-9a-f]{64}$/.test(agreementDocument.checksum_sha256) ||
      !/^[0-9a-f]{64}$/.test(ownershipDocument.checksum_sha256) ||
      !agreementDocument.verified_at || !ownershipDocument.verified_at)
    throw new Error("Owner acceptance requires currently verified, title-linked agreement and ownership documents with SHA-256 checksums");

  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
    documents: {
      executedAgreement: {
        documentId: agreementDocument.id,
        checksumSha256: agreementDocument.checksum_sha256,
      },
      ownershipChain: {
        documentId: ownershipDocument.id,
        checksumSha256: ownershipDocument.checksum_sha256,
      },
    },
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) => document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) => document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument || !ownershipDocument)
    throw new Error("Select a verified, title-linked executed distribution agreement and ownership document from the Creator Vault");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (Math.round((data.rightsOwnerSharePct + data.distributorSharePct) * 100) !== 10000)
    throw new Error("Title-specific revenue shares must total exactly 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        type: "EXECUTED_DISTRIBUTION_AGREEMENT",
        documentId: agreementDocument.id,
        agreementReference: agreementDocument.id,
        fileName: agreementDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        type: "OWNERSHIP_CHAIN_OF_TITLE",
        documentId: ownershipDocument.id,
        ownershipReference: ownershipDocument.id,
        fileName: ownershipDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the displayed agreement's Net Receipts definition and applicable adjustments. Review the title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge Legal approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) => document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) => document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument || !ownershipDocument)
    throw new Error("Select a verified, title-linked executed distribution agreement and ownership document from the Creator Vault");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (Math.round((data.rightsOwnerSharePct + data.distributorSharePct) * 100) !== 10000)
    throw new Error("Title-specific revenue shares must total exactly 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        type: "EXECUTED_DISTRIBUTION_AGREEMENT",
        documentId: agreementDocument.id,
        agreementReference: agreementDocument.id,
        fileName: agreementDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        type: "OWNERSHIP_CHAIN_OF_TITLE",
        documentId: ownershipDocument.id,
        ownershipReference: ownershipDocument.id,
        fileName: ownershipDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the displayed agreement's Net Receipts definition and applicable adjustments. Review the title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge Legal approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=${lic.owner_user_id}
        or (${lic.owner_account_type}='studio' and d.owner_organization_id=${lic.owner_organization_id})
      )`;
  const currentAgreementDocument = verifiedDocuments.find((document) =>
    document.id === agreementDocumentId &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const currentOwnershipDocument = verifiedDocuments.find((document) =>
    document.id === ownershipDocumentId &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" &&
    document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!currentAgreementDocument?.checksum_sha256 || !currentOwnershipDocument?.checksum_sha256 ||
      !/^[0-9a-f]{64}$/.test(currentAgreementDocument.checksum_sha256) ||
      !/^[0-9a-f]{64}$/.test(currentOwnershipDocument.checksum_sha256) ||
      !currentAgreementDocument.verified_at || !currentOwnershipDocument.verified_at)
    throw new Error("Both ownership and executed agreement documents must remain verified, title-linked and checksum-pinned");

  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
    documents: {
      executedAgreement: {
        documentId: currentAgreementDocument.id,
        checksumSha256: currentAgreementDocument.checksum_sha256,
      },
      ownershipChain: {
        documentId: currentOwnershipDocument.id,
        checksumSha256: currentOwnershipDocument.checksum_sha256,
      },
    },
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms or linked evidence changed after owner acceptance; create a new version and obtain fresh acceptance");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) => document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) => document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument || !ownershipDocument)
    throw new Error("Select a verified, title-linked executed distribution agreement and ownership document from the Creator Vault");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (Math.round((data.rightsOwnerSharePct + data.distributorSharePct) * 100) !== 10000)
    throw new Error("Title-specific revenue shares must total exactly 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        type: "EXECUTED_DISTRIBUTION_AGREEMENT",
        documentId: agreementDocument.id,
        agreementReference: agreementDocument.id,
        fileName: agreementDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        type: "OWNERSHIP_CHAIN_OF_TITLE",
        documentId: ownershipDocument.id,
        ownershipReference: ownershipDocument.id,
        fileName: ownershipDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the displayed agreement's Net Receipts definition and applicable adjustments. Review the title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge Legal approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) => document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) => document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument || !ownershipDocument)
    throw new Error("Select a verified, title-linked executed distribution agreement and ownership document from the Creator Vault");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (Math.round((data.rightsOwnerSharePct + data.distributorSharePct) * 100) !== 10000)
    throw new Error("Title-specific revenue shares must total exactly 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        type: "EXECUTED_DISTRIBUTION_AGREEMENT",
        documentId: agreementDocument.id,
        agreementReference: agreementDocument.id,
        fileName: agreementDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        type: "OWNERSHIP_CHAIN_OF_TITLE",
        documentId: ownershipDocument.id,
        ownershipReference: ownershipDocument.id,
        fileName: ownershipDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the displayed agreement's Net Receipts definition and applicable adjustments. Review the title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge Legal approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=t.owner_user_id
        or (t.owner_account_type='studio' and d.owner_organization_id=t.owner_organization_id)
      )`;
  const agreementDocument = verifiedDocuments.find((document) =>
    document.id === agreementEvidence.documentId &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = verifiedDocuments.find((document) =>
    document.id === ownershipEvidence.documentId &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" &&
    document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument?.checksum_sha256 || !ownershipDocument?.checksum_sha256 ||
      !/^[0-9a-f]{64}$/.test(agreementDocument.checksum_sha256) ||
      !/^[0-9a-f]{64}$/.test(ownershipDocument.checksum_sha256) ||
      !agreementDocument.verified_at || !ownershipDocument.verified_at)
    throw new Error("Owner acceptance requires currently verified, title-linked agreement and ownership documents with SHA-256 checksums");

  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
    documents: {
      executedAgreement: {
        documentId: agreementDocument.id,
        checksumSha256: agreementDocument.checksum_sha256,
      },
      ownershipChain: {
        documentId: ownershipDocument.id,
        checksumSha256: ownershipDocument.checksum_sha256,
      },
    },
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) => document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) => document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument || !ownershipDocument)
    throw new Error("Select a verified, title-linked executed distribution agreement and ownership document from the Creator Vault");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (Math.round((data.rightsOwnerSharePct + data.distributorSharePct) * 100) !== 10000)
    throw new Error("Title-specific revenue shares must total exactly 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        type: "EXECUTED_DISTRIBUTION_AGREEMENT",
        documentId: agreementDocument.id,
        agreementReference: agreementDocument.id,
        fileName: agreementDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        type: "OWNERSHIP_CHAIN_OF_TITLE",
        documentId: ownershipDocument.id,
        ownershipReference: ownershipDocument.id,
        fileName: ownershipDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the displayed agreement's Net Receipts definition and applicable adjustments. Review the title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge Legal approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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


      and (
        d.owner_user_id=${title.owner_user_id}
        or (${title.owner_account_type}='studio' and d.owner_organization_id=${title.owner_organization_id})
      )`;
  const agreementDocument = documents.find((document) => document.id === data.agreementReference &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type) &&
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type));
  const ownershipDocument = documents.find((document) => document.id === data.ownershipReference &&
    document.document_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
  if (!agreementDocument || !ownershipDocument)
    throw new Error("Select a verified, title-linked executed distribution agreement and ownership document from the Creator Vault");
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (Math.round((data.rightsOwnerSharePct + data.distributorSharePct) * 100) !== 10000)
    throw new Error("Title-specific revenue shares must total exactly 100%");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        type: "EXECUTED_DISTRIBUTION_AGREEMENT",
        documentId: agreementDocument.id,
        agreementReference: agreementDocument.id,
        fileName: agreementDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        type: "OWNERSHIP_CHAIN_OF_TITLE",
        documentId: ownershipDocument.id,
        ownershipReference: ownershipDocument.id,
        fileName: ownershipDocument.file_name,
        verificationStatus: "DOCUMENT_VERIFIED_LEGAL_REVIEW_PENDING",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      }, {
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: data.rightsOwnerSharePct, distributorSharePct: data.distributorSharePct, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',
    ${data.rightsOwnerSharePct},${data.distributorSharePct}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: `Bridge has prepared a title-specific non-exclusive digital TVOD proposal with ${data.rightsOwnerSharePct}% rights-holder share and ${data.distributorSharePct}% Crayons Loop share, subject to the displayed agreement's Net Receipts definition and applicable adjustments. Review the title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge Legal approval remains separate.`,
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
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
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>; title_name: string; territories: string[]; languages: string[]; media: string[]; effective_at: string; expires_at: string }>`select l.revenue_share_percent,l.scope,l.exclusivity,l.effective_at,l.expires_at,g.evidence,g.territories,g.languages,g.media,t.name as title_name from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id join bridge_titles t on t.id=l.title_id where l.id=${lic.id} for update of l,g,t`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      !Number.isFinite(Number(snapshot?.revenue_share_percent)) ||
      terms?.rightsOwnerSharePct !== Number(snapshot?.revenue_share_percent) ||
      !Number.isFinite(terms?.distributorSharePct) ||
      Math.round((Number(terms?.rightsOwnerSharePct) + Number(terms?.distributorSharePct)) * 100) !== 10000 ||
      terms?.exploitationModel !== "TVOD" || terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact title-specific non-exclusive TVOD terms totaling 100%");
  const agreementSnapshot = {
    titleId: lic.title_id, titleName: snapshot.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: snapshot.scope, exclusivity: snapshot.exclusivity,
    territories: snapshot.territories, languages: snapshot.languages, media: snapshot.media,
    effectiveAt: snapshot.effective_at, expiresAt: snapshot.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const agreementSha256 = await sha256Hex(JSON.stringify(agreementSnapshot));
  await tx`insert into bridge_title_license_acceptances
    (license_id,title_id,owner_user_id,agreement_version,agreement_sha256,agreement_snapshot,authority_confirmed,agreement_accepted)
    values (${lic.id},${lic.title_id},${actor.userId},${lic.agreement_version},${agreementSha256},
      ${JSON.stringify(agreementSnapshot)}::jsonb,true,true)`;
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer authorization is required");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string | Date; expires_at: string | Date; created_by: string; agreement_version: string; title_status: string; title_name: string; scope: string; exclusivity: string;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,t.status as title_status,t.name as title_name
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  const [acceptance] = await tx<{ id: string; agreement_version: string; owner_user_id: string; agreement_sha256: string; agreement_snapshot: Record<string, unknown> }>`select id,agreement_version,owner_user_id,agreement_sha256,agreement_snapshot
    from bridge_title_license_acceptances
    where license_id=${lic.id} and title_id=${lic.title_id}
      and owner_user_id=${lic.owner_user_id} and agreement_version=${lic.agreement_version}
      and authority_confirmed=true and agreement_accepted=true
    for update`;
  if (!acceptance || !/^[0-9a-f]{64}$/.test(acceptance.agreement_sha256))
    throw new Error("Immutable owner acceptance evidence is required before Legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{ status: string; territories: string[]; languages: string[]; media: string[]; evidence: Array<{ type?: string; documentId?: string; commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select status,territories,languages,media,evidence from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  const agreementDocumentId = grant.evidence?.find((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)?.documentId;
  const ownershipDocumentId = grant.evidence?.find((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)?.documentId;
  const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!agreementDocumentId || !ownershipDocumentId || !terms ||
      !Number.isFinite(terms.rightsOwnerSharePct) || !Number.isFinite(terms.distributorSharePct) ||
      Math.round((Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct)) * 100) !== 10000 ||
      terms.exploitationModel !== "TVOD" || terms.agreementVersion !== lic.agreement_version)
    throw new Error("Verified title-linked ownership and executed TVOD agreement evidence with matching title-specific terms are required");
  const currentAgreementSnapshot = {
    titleId: lic.title_id, titleName: lic.title_name, licenseId: lic.id,
    agreementVersion: lic.agreement_version, scope: lic.scope, exclusivity: lic.exclusivity,
    territories: grant.territories, languages: grant.languages, media: grant.media,
    effectiveAt: lic.effective_at, expiresAt: lic.expires_at,
    rightsOwnerSharePct: terms.rightsOwnerSharePct, distributorSharePct: terms.distributorSharePct,
    exploitationModel: terms.exploitationModel,
  };
  const currentAgreementSha256 = await sha256Hex(JSON.stringify(currentAgreementSnapshot));
  if (currentAgreementSha256 !== acceptance.agreement_sha256)
    throw new Error("Agreement terms changed after owner acceptance; create a new version and obtain fresh acceptance");
  const verifiedDocuments = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id
    where dl.title_id=${lic.title_id} and d.id=any(${[agreementDocumentId, ownershipDocumentId]}::text[])
      and (
        (d.id=${agreementDocumentId} and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT'))
        or
        (d.id=${ownershipDocumentId} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE')
      )
      and d.status='VERIFIED' and d.revoked_at is null`;
  if (!verifiedDocuments.some((document) => document.id === agreementDocumentId) ||
      !verifiedDocuments.some((document) => document.id === ownershipDocumentId))
    throw new Error("Both ownership and executed agreement documents must be verified and linked to this title");
  for (const documentId of [agreementDocumentId, ownershipDocumentId]) {
    await tx`insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reason,reviewer_user_id)
      select ${lic.title_id},'creator_document',${documentId},'ACCEPTED_AS_EVIDENCE',${data.note},${actor.userId}
      where not exists (
        select 1 from bridge_legal_evidence_reviews
        where title_id=${lic.title_id} and source_kind='creator_document'
          and document_id=${documentId} and decision='ACCEPTED_AS_EVIDENCE'
      )`;
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    rights_owner_share_percent=${terms.rightsOwnerSharePct},distributor_share_percent=${terms.distributorSharePct},
    agreement_document_id=${agreementDocumentId},updated_at=now() where id=${lic.id}`;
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
      rights_grant_id: string; territories: string[]; languages: string[]; media: string[]; title_name: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence,t.name as title_name
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      join bridge_titles t on t.id=l.title_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms ?? null,
      effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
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

