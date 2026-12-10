import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle, canOperateOnTitle, canReadLegalReviewData, canReadQcReviewData, type Actor } from "./rbac";
import { hasVerifiedMasterAndArtwork } from "./asset-roles";
import { loadTitle } from "./titles";
import { loopLicenseInput } from "./workflow-policy";
import { GENERAL_DEFAULT_RIGHTS_TEMPLATE } from "./rights-template";
import { createHash } from "node:crypto";
import { requireActiveTitleLegalReviewerAssignment } from "./reviewer-assignment-policy";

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
  if (title.submission_type !== "finished_film")
    throw new Error("The fast digital licence template is only available for finished-film submissions");
  if (new Date(data.windowStart).toISOString() !== data.windowStart || new Date(data.windowEnd).toISOString() !== data.windowEnd ||
      new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("Confirmed ISO licence dates must be in the future and end after start");
  if (data.exclusivity !== "NON_EXCLUSIVE")
    throw new Error("The General Default Rights Template is non-exclusive");
  const start = new Date(data.windowStart);
  const expectedEnd = new Date(start);
  expectedEnd.setUTCFullYear(expectedEnd.getUTCFullYear() + GENERAL_DEFAULT_RIGHTS_TEMPLATE.termYears);
  if (expectedEnd.toISOString() !== data.windowEnd)
    throw new Error("The licence end date must match the five-year General Default Rights Template");
  const termYears = GENERAL_DEFAULT_RIGHTS_TEMPLATE.termYears;
  const shares = [data.rightsOwnerSharePct, data.bridgePoolSharePct, data.bridgeShareOfBridgePoolPct, data.loopShareOfBridgePoolPct];
  if (shares.some((value) => !Number.isInteger(value) || value < 0 || value > 100) ||
      data.rightsOwnerSharePct + data.bridgePoolSharePct !== 100 ||
      data.bridgeShareOfBridgePoolPct + data.loopShareOfBridgePoolPct !== 100)
    throw new Error("Custom revenue shares must be explicitly allocated and total 100%");
  if (!data.exploitationModel.trim() || !data.netReceiptsDefinition.trim() || !data.agreementVersion.trim())
    throw new Error("Exploitation model, Net Receipts definition and agreement version are required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        agreementReference: data.agreementReference,
        ownershipReference: data.ownershipReference,
        template: GENERAL_DEFAULT_RIGHTS_TEMPLATE,
        commercialTerms: {
          rightsOwnerSharePct: data.rightsOwnerSharePct,
          bridgePoolSharePct: data.bridgePoolSharePct,
          bridgeShareOfBridgePoolPct: data.bridgeShareOfBridgePoolPct,
          loopShareOfBridgePoolPct: data.loopShareOfBridgePoolPct,
          effectiveSharePct: {
            rightsOwner: data.rightsOwnerSharePct,
            bridge: data.bridgePoolSharePct * data.bridgeShareOfBridgePoolPct / 100,
            loop: data.bridgePoolSharePct * data.loopShareOfBridgePoolPct / 100,
          },
          loopPlatformTerm: GENERAL_DEFAULT_RIGHTS_TEMPLATE.loopPlatformTerm,
          buyerSublicenceTermYears: 5,
          thirdPartySublicensing: "ALLOW_WITHIN_APPROVED_SCOPE",
          exploitationModel: data.exploitationModel,
          agreementVersion: data.agreementVersion,
          netReceiptsDefinition: data.netReceiptsDefinition,
          revenueRecipientModel: "RIGHTS_OWNER_AND_BRIDGE_LOOP",
        },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',${data.rightsOwnerSharePct},${termYears},${data.windowStart},${data.windowEnd},
    ${data.agreementVersion},${actor.userId}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: "Bridge has prepared a non-exclusive digital distribution licence proposal. Review the exact title, rights, language, territory, five-year term, revenue recipients, and the full commercial terms/Net Receipts definition before accepting. Only an authorized rights owner or studio representative may accept. Independent Bridge Legal approval and destination-specific publication remain separate.",
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, termYears: 5,
    revenueWaterfall: {
      rightsOwnerPct: data.rightsOwnerSharePct,
      bridgePoolPct: data.bridgePoolSharePct,
      bridgeShareOfPoolPct: data.bridgeShareOfBridgePoolPct,
      loopShareOfPoolPct: data.loopShareOfBridgePoolPct,
      effective: {
        rightsOwnerPct: data.rightsOwnerSharePct,
        bridgePct: data.bridgePoolSharePct * data.bridgeShareOfBridgePoolPct / 100,
        loopPct: data.bridgePoolSharePct * data.loopShareOfBridgePoolPct / 100,
      },
    },
    agreementVersion: data.agreementVersion, ownerAcceptanceRequired: true,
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
  agreementVersion: z.string().trim().min(8).max(120),
  acceptTerms: z.literal(true),
});

export async function acceptDigitalLicense(tx: Sql, actor: Actor, data: z.infer<typeof acceptLicenseInput>) {
  data = acceptLicenseInput.parse(data);
  if (!actor.emailVerified || actor.internalRole || !["studio", "independent_creator"].includes(actor.accountType))
    throw new Error("Only a verified studio, creator, or rights-owner account may accept this licence");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
    rights_grant_id: string; effective_at: string | null; expires_at: string | null;
  }>`select id,title_id,owner_user_id,status,agreement_version,rights_grant_id,effective_at,expires_at
    from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  if (!lic.effective_at || !lic.expires_at || new Date(lic.expires_at) <= new Date(lic.effective_at))
    throw new Error("Confirmed licence dates are required before owner acceptance");
  const [snapshot] = await tx<{
    scope: string; exclusivity: string; term_years: number; owner_user_id: string; status: string;
    evidence: Array<{ commercialTerms?: {
      rightsOwnerSharePct?: number; bridgePoolSharePct?: number;
      bridgeShareOfBridgePoolPct?: number; loopShareOfBridgePoolPct?: number;
      exploitationModel?: string; agreementVersion?: string; netReceiptsDefinition?: string;
      effectiveSharePct?: { rightsOwner?: number; bridge?: number; loop?: number };
      loopPlatformTerm?: string; buyerSublicenceTermYears?: number;
      thirdPartySublicensing?: string;
    } }>;
  }>`select l.scope,l.exclusivity,l.term_years,l.owner_user_id,l.status,g.evidence
    from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
    where l.id=${lic.id} for update of l,g`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (!snapshot || snapshot.status !== "DRAFT" || snapshot.owner_user_id !== actor.userId ||
      snapshot.scope !== "DIGITAL_DISTRIBUTION" || snapshot.exclusivity !== "NON_EXCLUSIVE" ||
      Number(snapshot.term_years) !== 5 || terms?.agreementVersion !== lic.agreement_version ||
      !terms?.exploitationModel || !terms?.netReceiptsDefinition ||
      terms.loopPlatformTerm !== GENERAL_DEFAULT_RIGHTS_TEMPLATE.loopPlatformTerm ||
      terms.buyerSublicenceTermYears !== 5 ||
      terms.thirdPartySublicensing !== "ALLOW_WITHIN_APPROVED_SCOPE")
    throw new Error("Owner acceptance requires the immutable five-year Bridge and ongoing Loop licence terms");
  const shares = [terms.rightsOwnerSharePct, terms.bridgePoolSharePct,
    terms.bridgeShareOfBridgePoolPct, terms.loopShareOfBridgePoolPct];
  if (shares.some((value) => value === undefined || !Number.isFinite(value) || value < 0 || value > 100) ||
      Number(terms.rightsOwnerSharePct) + Number(terms.bridgePoolSharePct) !== 100 ||
      Number(terms.bridgeShareOfBridgePoolPct) + Number(terms.loopShareOfBridgePoolPct) !== 100)
    throw new Error("Revenue waterfall must contain both complete 100% allocations");
  const canonicalTerms = {
    titleId: lic.title_id,
    licenseId: lic.id,
    rightsGrantId: lic.rights_grant_id,
    agreementVersion: lic.agreement_version,
    scope: snapshot.scope,
    exclusivity: snapshot.exclusivity,
    territory: "WORLDWIDE",
    languages: ["ALL"],
    bridgeTermYears: 5,
    bridgeStart: new Date(lic.effective_at).toISOString(),
    bridgeEnd: new Date(lic.expires_at).toISOString(),
    loopPlatformTerm: terms.loopPlatformTerm,
    buyerSublicenceTermYears: terms.buyerSublicenceTermYears,
    thirdPartySublicensing: terms.thirdPartySublicensing,
    commercialTerms: terms,
  };
  const termsHash = createHash("sha256").update(JSON.stringify(canonicalTerms)).digest("hex");
  const [grant] = await tx<{ status: string }>`select status from bridge_rights_grants
    where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("The associated rights grant is no longer a draft");
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',
    owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now(),
    owner_acceptance_method='BRIDGE_ELECTRONIC_CLICK',
    owner_acceptance_terms_version=${lic.agreement_version},
    owner_acceptance_terms_hash=${termsHash}
    where id=${lic.id}`;
  await notifyTitleOwner(tx, {
    titleId: lic.title_id, eventKey: `title-license:${lic.id}:owner-accepted`,
    category: "LICENSING", title: "Electronic licence acceptance recorded",
    message: "Your electronic acceptance is timestamped and linked to this exact terms version. It is separate from an executed agreement document and independent Bridge Legal approval.",
    targetPath: `/title/${lic.title_id}?tab=licensing`,
  });
  await audit(tx, actor.userId, lic.title_id, "license.owner_accepted", {
    licenseId: lic.id, agreementVersion: lic.agreement_version,
    acceptanceMethod: "BRIDGE_ELECTRONIC_CLICK", termsHash, terms: canonicalTerms,
    acceptedBy: actor.userId,
  });
  return { status: "OWNER_ACCEPTED" as const, termsHash };
}

export const acceptBridgeDigitalLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(acceptLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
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
    status: string; effective_at: string | null; expires_at: string | null; created_by: string;
    agreement_version: string; agreement_document_id: string | null; title_status: string;
    owner_acceptance_method: string | null; owner_acceptance_terms_version: string | null; owner_acceptance_terms_hash: string | null;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,
      l.created_by,l.agreement_version,l.agreement_document_id,t.status as title_status,
      l.owner_acceptance_method,l.owner_acceptance_terms_version,l.owner_acceptance_terms_hash
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  await requireActiveTitleLegalReviewerAssignment(tx, actor, lic.title_id);
  if (!lic.effective_at || !lic.expires_at || new Date(lic.expires_at) <= new Date(lic.effective_at))
    throw new Error("Confirmed licence start and end dates are required before legal approval");
  if (!lic.agreement_document_id) throw new Error("An executed agreement document must be linked before legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (lic.owner_acceptance_method !== "BRIDGE_ELECTRONIC_CLICK" ||
      lic.owner_acceptance_terms_version !== lic.agreement_version ||
      !lic.owner_acceptance_terms_hash || !/^[0-9a-f]{64}$/.test(lic.owner_acceptance_terms_hash))
    throw new Error("Owner electronic acceptance must be recorded against this exact terms version before independent Legal approval");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{
    status: string; languages: string[]; territories: string[]; exclusivity: string;
    window_start: string; window_end: string; evidence: Array<{ commercialTerms?: {
      rightsOwnerSharePct?: number; bridgePoolSharePct?: number; bridgeShareOfBridgePoolPct?: number; loopShareOfBridgePoolPct?: number;
      exploitationModel?: string; agreementVersion?: string; netReceiptsDefinition?: string;
    } }>;
  }>`select status,languages,territories,exclusivity,window_start,window_end,evidence
    from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  if (!grant.window_start || !grant.window_end ||
      new Date(grant.window_start).toISOString() !== new Date(lic.effective_at).toISOString() ||
      new Date(grant.window_end).toISOString() !== new Date(lic.expires_at).toISOString())
    throw new Error("Rights grant dates must exactly match the owner-accepted agreement");
  const terms = grant.evidence.find((entry) => entry.commercialTerms)?.commercialTerms;
  const shares = [terms?.rightsOwnerSharePct, terms?.bridgePoolSharePct, terms?.bridgeShareOfBridgePoolPct, terms?.loopShareOfBridgePoolPct];
  if (!terms || terms.agreementVersion !== lic.agreement_version || !terms.exploitationModel ||
      !terms.netReceiptsDefinition ||
      shares.some((value) => value === undefined || !Number.isFinite(value) || value < 0 || value > 100) ||
      Number(terms.rightsOwnerSharePct ?? -1) + Number(terms.bridgePoolSharePct ?? -1) !== 100 ||
      Number(terms.bridgeShareOfBridgePoolPct ?? -1) + Number(terms.loopShareOfBridgePoolPct ?? -1) !== 100)
    throw new Error("Approved terms must match the owner-accepted commercial agreement and total 100%");
  if (grant.exclusivity !== "NON_EXCLUSIVE" || !grant.territories.length || !grant.languages.length)
    throw new Error("Non-exclusive rights, territory and language scope are required");
  const [document] = await tx<{ status: string; revoked_at: string | null; document_type: string }>`select d.status,d.revoked_at,d.document_type
    from bridge_creator_documents d
    where d.id=${lic.agreement_document_id} and d.owner_user_id=${lic.owner_user_id}`;
  if (!document || document.status !== "VERIFIED" || document.revoked_at ||
      !["FINISHED_FILM_AGREEMENT","DISTRIBUTION_AGREEMENT"].includes(document.document_type))
    throw new Error("The linked executed agreement must be a verified, non-revoked owner document");
  const [ownership] = await tx<{ accepted: boolean }>`select exists (
    select 1
    from bridge_title_document_links dl
    join bridge_creator_documents d on d.id=dl.document_id
    join bridge_legal_evidence_reviews r on r.title_id=dl.title_id and r.document_id=dl.document_id
    where dl.title_id=${lic.title_id} and dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
      and d.owner_user_id=${lic.owner_user_id} and d.status='VERIFIED' and d.revoked_at is null
      and r.source_kind='creator_document' and r.decision='ACCEPTED_AS_EVIDENCE'
  ) as accepted`;
  const [agreementReview] = await tx<{ accepted: boolean }>`select exists (
    select 1 from bridge_legal_evidence_reviews
    where title_id=${lic.title_id} and source_kind='creator_document'
      and document_id=${lic.agreement_document_id} and decision='ACCEPTED_AS_EVIDENCE'
  ) as accepted`;
  if (!ownership?.accepted || !agreementReview?.accepted)
    throw new Error("Independent Legal acceptance of the executed agreement and ownership evidence is required");
  const [acceptedHash] = await tx<{ terms_hash: string }>`select owner_acceptance_terms_hash as terms_hash
    from bridge_title_licenses where id=${lic.id} and status='OWNER_ACCEPTED'`;
  if (!acceptedHash?.terms_hash || !/^[0-9a-f]{64}$/.test(acceptedHash.terms_hash))
    throw new Error("Electronic owner acceptance snapshot is missing");
  if (grant.window_start.toString() === "" || grant.window_end.toString() === "")
    throw new Error("Confirmed licence dates are missing");
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},updated_at=now() where id=${lic.id}`;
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
  await audit(tx, actor.userId, lic.title_id, "license.digital_approved", {
    licenseId: lic.id, grantId: lic.rights_grant_id, agreementVersion: lic.agreement_version, ownerAcceptanceTermsHash: lic.owner_acceptance_terms_hash, note: data.note,
  });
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
      owner_acceptance_method: string | null; owner_acceptance_terms_hash: string | null;
      rights_grant_id: string; territories: string[]; languages: string[];
      evidence: Array<{ commercialTerms?: {
        rightsOwnerSharePct?: number; bridgePoolSharePct?: number;
        bridgeShareOfBridgePoolPct?: number; loopShareOfBridgePoolPct?: number;
        effectiveSharePct?: { rightsOwner: number; bridge: number; loop: number };
        loopPlatformTerm?: string; buyerSublicenceTermYears?: number;
        thirdPartySublicensing?: string;
      } }>;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.owner_acceptance_method,
      l.owner_acceptance_terms_hash,l.rights_grant_id,
      g.territories,g.languages,g.evidence
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => {
      const commercialTerms = row.evidence.find((entry) => entry.commercialTerms)?.commercialTerms ?? null;
      return {
        id: row.id, status: row.status, scope: row.scope, exclusivity: row.exclusivity,
        revenue_share_percent: Number(row.revenue_share_percent), term_years: Number(row.term_years),
        effective_at: safeIsoDate(row.effective_at), expires_at: safeIsoDate(row.expires_at),
        owner_accepted_at: row.owner_accepted_at ? safeIsoDate(row.owner_accepted_at) : null,
        agreement_version: row.agreement_version, owner_acceptance_method: row.owner_acceptance_method,
        owner_acceptance_terms_hash: row.owner_acceptance_terms_hash, rights_grant_id: row.rights_grant_id,
        territories: row.territories, languages: row.languages, commercialTerms,
      };
    }) };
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

