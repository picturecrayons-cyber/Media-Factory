import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle, canOperateOnTitle, canReadLegalReviewData, canReadQcReviewData, type Actor } from "./rbac";
import { hasVerifiedMasterAndArtwork } from "./asset-roles";
import { loadTitle } from "./titles";
import { JANANAM_TITLE_ID, loopLicenseInput, ownerAcceptanceMatchesRightsScope } from "./workflow-policy";
import { hasIndependentLegalEvidence } from "./title-evidence-policy";

const JANANAM_DIGITAL_LICENSE = {
  scope: "DIGITAL_DISTRIBUTION",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  exclusivity: "NON_EXCLUSIVE",
  rightsOwnerSharePct: 80,
  distributorSharePct: 20,
  exploitationModel: "TVOD",
  agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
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
    language: string;
  }>`select owner_user_id,owner_account_type,owner_organization_id,status,submission_type,language from bridge_titles where id=${data.titleId} for update`;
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
  if (!title.language?.trim() || !data.languages.some((language) =>
    language.trim().toLocaleLowerCase() === title.language.trim().toLocaleLowerCase()
  )) {
    throw new Error(`Rights scope must include the canonical title language (${title.language || "not recorded"}).`);
  }
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  // Jananam's fixed 80:20 TVOD terms are scoped to Jananam only.
  // Other titles retain their independently recorded rights and commercial terms.
  if (data.titleId === JANANAM_TITLE_ID &&
      (data.exclusivity !== JANANAM_DIGITAL_LICENSE.exclusivity ||
       data.rightsOwnerSharePct !== JANANAM_DIGITAL_LICENSE.rightsOwnerSharePct ||
       data.distributorSharePct !== JANANAM_DIGITAL_LICENSE.distributorSharePct ||
       data.exploitationModel !== JANANAM_DIGITAL_LICENSE.exploitationModel ||
       data.agreementVersion !== JANANAM_DIGITAL_LICENSE.agreementVersion)) {
    throw new Error("Jananam requires its exact non-exclusive 80:20 TVOD agreement terms");
  }
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      ${JSON.stringify(["DIGITAL","CRAYONS_LOOP",data.exploitationModel])}::jsonb,${data.windowStart},${data.windowEnd},${data.exclusivity},
      ${JSON.stringify([{
        agreementReference: data.agreementReference,
        ownershipReference: data.ownershipReference,
        commercialTerms: {
          rightsOwnerSharePct: data.rightsOwnerSharePct,
          distributorSharePct: data.distributorSharePct,
          exploitationModel: data.exploitationModel,
          agreementVersion: data.agreementVersion,
        },
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,
    rights_owner_share_percent,distributor_share_percent,requested_rights_model,requested_term_type,
    requested_third_party_distribution_policy,term_years,effective_at,expires_at,agreement_version,created_by
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION',${data.exclusivity},${data.rightsOwnerSharePct},
    ${data.rightsOwnerSharePct},${data.distributorSharePct},
    ${data.exclusivity === "NON_EXCLUSIVE" ? "DIGITAL_NON_EXCLUSIVE" : "DIGITAL_EXCLUSIVE"},
    'FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',${termYears},${data.windowStart},${data.windowEnd},
    ${data.agreementVersion},${actor.userId}
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: "Bridge has prepared a " + data.exclusivity.toLowerCase() + " digital " + data.exploitationModel +
      " licence proposal with " + data.rightsOwnerSharePct + "% rights-holder share and " + data.distributorSharePct +
      "% Crayons Loop share. Review the exact title, destination, rights, territory, language, term and commercial terms. " +
      "Accept only if authorized to bind the rights owner. Bridge approval remains separate.",
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id,
    commercialTerms: {
      rightsOwnerSharePct: data.rightsOwnerSharePct,
      distributorSharePct: data.distributorSharePct,
      exploitationModel: data.exploitationModel,
      agreementVersion: data.agreementVersion,
    },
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
  if (alreadyAttached[0]?.exists) {
    if (data.evidenceType === "EXECUTED_DISTRIBUTION_AGREEMENT") {
      const [license] = await tx<{ id: string }>`update bridge_title_licenses
        set agreement_document_id=${document.id},updated_at=now()
        where title_id=${grant.title_id} and rights_grant_id=${grant.id}
          and status='PENDING_OWNER_ACCEPTANCE'
        returning id`;
      if (!license) throw new Error("The matching pending title licence must exist before attaching the executed agreement");
    }
    return { grantId: grant.id, documentId: document.id, status: "DRAFT" as const, alreadyAttached: true };
  }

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
  if (data.evidenceType === "EXECUTED_DISTRIBUTION_AGREEMENT") {
    const [license] = await tx<{ id: string }>`update bridge_title_licenses
      set agreement_document_id=${document.id},updated_at=now()
      where title_id=${grant.title_id} and rights_grant_id=${grant.id}
        and status='PENDING_OWNER_ACCEPTANCE'
      returning id`;
    if (!license) throw new Error("The matching pending title licence must exist before attaching the executed agreement");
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
  agreementVersion: z.string().trim().min(8).max(128),
});

export async function acceptDigitalLicense(tx: Sql, actor: Actor, data: z.infer<typeof acceptLicenseInput>) {
  data = acceptLicenseInput.parse(data);
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
    exclusivity: string; revenue_share_percent: number | string;
    rights_owner_share_percent: number | string | null; distributor_share_percent: number | string | null;
    agreement_document_id: string | null;
  }>`select id,title_id,owner_user_id,status,agreement_version,exclusivity,revenue_share_percent,
    rights_owner_share_percent,distributor_share_percent,agreement_document_id
    from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{
    revenue_share_percent: number; scope: string; exclusivity: string;
    territories: string[]; languages: string[]; window_start: string; window_end: string;
    evidence: Array<{
      type?: string;
      documentId?: string;
      agreementReference?: string;
      ownershipReference?: string;
      commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string };
    }>;
    media: string[];
    rights_owner_share_percent: number | string | null;
    distributor_share_percent: number | string | null;
    agreement_document_id: string | null;
    title_id: string;
    title_language: string;
  }>`select l.revenue_share_percent,l.rights_owner_share_percent,l.distributor_share_percent,l.agreement_document_id,
      l.scope,l.exclusivity,l.title_id,g.territories,g.languages,g.window_start,g.window_end,g.evidence,g.media,
      t.language as title_language
    from bridge_title_licenses l
    join bridge_rights_grants g on g.id=l.rights_grant_id
    join bridge_titles t on t.id=l.title_id
    where l.id=${lic.id} for update`;
  const matchingEvidence = snapshot?.evidence?.find(
    (entry) => entry.commercialTerms?.agreementVersion === lic.agreement_version,
  );
  const terms = matchingEvidence?.commercialTerms;
  const referencesRecorded = Boolean(
    snapshot?.evidence?.some((entry) => entry.agreementReference?.trim()) &&
    snapshot?.evidence?.some((entry) => entry.ownershipReference?.trim()) &&
    snapshot?.agreement_document_id &&
    snapshot?.evidence?.some((entry) =>
      entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId === snapshot.agreement_document_id
    ),
  );
  const rightsScopeValid = snapshot ? ownerAcceptanceMatchesRightsScope({
    territories: snapshot.territories, languages: snapshot.languages,
    windowStart: snapshot.window_start, windowEnd: snapshot.window_end,
  }, Date.now(), lic.title_id) : false;
  const grantLanguageMatchesTitle = Boolean(
    snapshot?.title_language?.trim() &&
    snapshot.languages.some((language) =>
      language.trim().toLocaleLowerCase() === snapshot.title_language.trim().toLocaleLowerCase()
    )
  );
  if (!grantLanguageMatchesTitle) {
    throw new Error(`Rights grant language must include the canonical title language (${snapshot?.title_language || "not recorded"}).`);
  }
  const termsMatch = Boolean(
    terms &&
    Number(snapshot?.revenue_share_percent) === terms.rightsOwnerSharePct &&
    Number(lic.revenue_share_percent) === terms.rightsOwnerSharePct &&
    Number(snapshot?.rights_owner_share_percent) === terms.rightsOwnerSharePct &&
    Number(snapshot?.distributor_share_percent) === terms.distributorSharePct &&
    Number(lic.rights_owner_share_percent) === terms.rightsOwnerSharePct &&
    Number(lic.distributor_share_percent) === terms.distributorSharePct &&
    snapshot?.exclusivity === lic.exclusivity &&
    Number(terms.rightsOwnerSharePct) + Number(terms.distributorSharePct) === 100 &&
    terms.agreementVersion === lic.agreement_version &&
    typeof terms.exploitationModel === "string" &&
    snapshot?.media.includes(terms.exploitationModel)
  );
  if (!rightsScopeValid || snapshot?.scope !== "DIGITAL_DISTRIBUTION" ||
      !snapshot?.media.includes("CRAYONS_LOOP") || !referencesRecorded || !termsMatch)
    throw new Error("Owner acceptance requires the exact saved title-specific territory, language, commercial split, exploitation model, agreement version and a valid future rights window");
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
  await notifyTitleOwner(tx, {
    titleId: lic.title_id,
    eventKey: `title-license:${lic.id}:owner-accepted`,
    category: "LICENSING",
    title: "Licence acceptance recorded",
    message: "Your acceptance has been recorded. Bridge will complete its independent rights and publication review.",
    targetPath: `/title/${lic.title_id}?tab=licensing`,
  });
  await audit(tx, actor.userId, lic.title_id, "license.owner_accepted", { licenseId: lic.id, agreementVersion: lic.agreement_version, territories: snapshot?.territories, languages: snapshot?.languages, windowStart: snapshot?.window_start, windowEnd: snapshot?.window_end, scope: snapshot?.scope, exclusivity: snapshot?.exclusivity, revenueSharePercent: snapshot?.revenue_share_percent, rightsOwnerSharePct: terms?.rightsOwnerSharePct, distributorSharePct: terms?.distributorSharePct, exploitationModel: terms?.exploitationModel });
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
    status: string; effective_at: string; expires_at: string; created_by: string; agreement_version: string; title_status: string;
    title_language: string;
    scope: string; exclusivity: string; revenue_share_percent: number;
    rights_owner_share_percent: number | null; distributor_share_percent: number | null;
    requested_rights_model: string | null; requested_term_type: string | null;
    requested_third_party_distribution_policy: string | null; agreement_document_id: string | null;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.scope,l.exclusivity,l.revenue_share_percent,
      l.rights_owner_share_percent,l.distributor_share_percent,l.requested_rights_model,l.requested_term_type,
      l.requested_third_party_distribution_policy,l.agreement_document_id,t.status as title_status,t.language as title_language
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this independent legal approval");
  if (lic.created_by === actor.userId)
    throw new Error("The licence author cannot approve their own licence");
  if (new Date(lic.expires_at) <= new Date()) throw new Error("Licence term has expired");
  const [grant] = await tx<{
    status: string; territories: string[]; languages: string[]; window_start: string | Date | null; window_end: string | Date | null;
    exclusivity: string; media: string[]; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }>;
  }>`select status,territories,languages,window_start,window_end,exclusivity,media,evidence
    from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  if (!grant.languages.some((language) =>
    language.trim().toLocaleLowerCase() === lic.title_language.trim().toLocaleLowerCase()
  )) {
    throw new Error(`Rights grant language must include the canonical title language (${lic.title_language || "not recorded"}).`);
  }
  if (!grant.window_start || !grant.window_end)
    throw new Error("Rights grant validity window is incomplete; start and end dates are required before approval");
  const grantWindowStart = new Date(grant.window_start).getTime();
  const grantWindowEnd = new Date(grant.window_end).getTime();
  if (!Number.isFinite(grantWindowStart) || !Number.isFinite(grantWindowEnd) || grantWindowEnd <= grantWindowStart)
    throw new Error("Rights grant validity window is invalid");
  if (grantWindowEnd <= Date.now())
    throw new Error("Rights grant validity window has expired");
  const grantTerms = grant.evidence?.find(
    (entry) => entry.commercialTerms?.agreementVersion === lic.agreement_version,
  )?.commercialTerms;
  const rightsScopeStillMatches = ownerAcceptanceMatchesRightsScope({
    territories: grant.territories, languages: grant.languages,
    windowStart: grant.window_start, windowEnd: grant.window_end,
  }, Date.now(), lic.title_id);
  const licenseWindowStillMatches = new Date(lic.effective_at).getTime() === new Date(grant.window_start).getTime() &&
    new Date(lic.expires_at).getTime() === new Date(grant.window_end).getTime();
  const sharesValid = Boolean(
    grantTerms &&
    Number(grantTerms.rightsOwnerSharePct) === Number(lic.revenue_share_percent) &&
    Number(grantTerms.rightsOwnerSharePct) === Number(lic.rights_owner_share_percent) &&
    Number(grantTerms.distributorSharePct) === Number(lic.distributor_share_percent) &&
    Number(grantTerms.rightsOwnerSharePct) + Number(grantTerms.distributorSharePct) === 100
  );
  if (!rightsScopeStillMatches || !licenseWindowStillMatches || lic.scope !== "DIGITAL_DISTRIBUTION" ||
      lic.exclusivity !== grant.exclusivity ||
      !lic.agreement_document_id ||
      !lic.requested_rights_model || !lic.requested_term_type || !lic.requested_third_party_distribution_policy ||
      !grant.media.includes("CRAYONS_LOOP") ||
      !grantTerms?.exploitationModel || !grant.media.includes(grantTerms.exploitationModel) ||
      !sharesValid || grantTerms?.agreementVersion !== lic.agreement_version) {
    throw new Error("Rights terms changed after owner acceptance. A new owner acceptance is required before legal approval.");
  }
  const [evidence] = await tx<{ ownership_accepted: boolean; agreement_accepted: boolean }>`
    select
      exists (
        select 1
        from jsonb_array_elements(coalesce(g.evidence, '[]'::jsonb)) item
        join bridge_title_document_links dl on dl.title_id=g.title_id and dl.document_id=item->>'documentId'
        join bridge_creator_documents d on d.id=dl.document_id and d.status='VERIFIED' and d.revoked_at is null
        join lateral (
          select r.decision,r.reviewer_user_id,r.reviewer_role
          from bridge_legal_evidence_reviews r
          where r.title_id=g.title_id and r.source_kind='creator_document' and r.document_id=dl.document_id
          order by r.reviewed_at desc,r.id desc limit 1
        ) latest on true
        where item->>'type'='OWNERSHIP_CHAIN_OF_TITLE'
          and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
          and latest.decision='ACCEPTED_AS_EVIDENCE'
          and latest.reviewer_role in ('LEGAL','RIGHTS')
          and latest.reviewer_user_id <> ${actor.userId}
          and latest.reviewer_user_id <> ${lic.created_by}
      ) as ownership_accepted,
      exists (
        select 1
        from jsonb_array_elements(coalesce(g.evidence, '[]'::jsonb)) item
        join bridge_title_document_links dl on dl.title_id=g.title_id and dl.document_id=item->>'documentId'
        join bridge_creator_documents d on d.id=dl.document_id and d.status='VERIFIED' and d.revoked_at is null
        join lateral (
          select r.decision,r.reviewer_user_id,r.reviewer_role
          from bridge_legal_evidence_reviews r
          where r.title_id=g.title_id and r.source_kind='creator_document' and r.document_id=dl.document_id
          order by r.reviewed_at desc,r.id desc limit 1
        ) latest on true
        where item->>'type'='EXECUTED_DISTRIBUTION_AGREEMENT'
          and upper(dl.evidence_type) in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
          and latest.decision='ACCEPTED_AS_EVIDENCE'
          and latest.reviewer_role in ('LEGAL','RIGHTS')
          and latest.reviewer_user_id <> ${actor.userId}
          and latest.reviewer_user_id <> ${lic.created_by}
      ) as agreement_accepted
    from bridge_rights_grants g
    where g.id=${lic.rights_grant_id} and g.title_id=${lic.title_id}
  `;
  if (!hasIndependentLegalEvidence(evidence ?? { ownership_accepted: false, agreement_accepted: false })) {
    throw new Error("Independent Legal acceptance is required for verified ownership-chain and executed-agreement documents before rights approval.");
  }
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set
    status='APPROVED',approved_at=now(),approved_by=${actor.userId},
    approved_rights_model=requested_rights_model,
    approved_term_type=requested_term_type,
    approved_third_party_distribution_policy=requested_third_party_distribution_policy,
    updated_at=now()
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
  await audit(tx, actor.userId, lic.title_id, "license.digital_approved", { licenseId: lic.id, grantId: lic.rights_grant_id, note: data.note, territories: grant.territories, languages: grant.languages, windowStart: grant.window_start, windowEnd: grant.window_end, scope: lic.scope, exclusivity: lic.exclusivity, revenueSharePercent: lic.revenue_share_percent, rightsOwnerSharePct: grantTerms?.rightsOwnerSharePct, distributorSharePct: grantTerms?.distributorSharePct });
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
      media: string[]; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> | null;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,g.media,g.evidence
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      where l.title_id=${data.titleId} and l.owner_user_id=${actor.userId}
      order by l.created_at desc limit 20`;
    return { licenses: rows.map((row) => ({
      ...row,
      commercialTerms: row.evidence?.find((entry) => entry?.commercialTerms?.agreementVersion === row.agreement_version)?.commercialTerms ?? null,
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
      window_start: string | null;
      window_end: string | null;
      created_by: string;
    }>`select status,window_start,window_end,created_by from bridge_rights_grants where id=${data.grantId} and title_id=${data.titleId} for update`;
    if (!grant || grant.status !== "DRAFT") throw new Error("License draft is unavailable");
    if (grant.created_by === actor.userId && actor.internalRole !== "super_admin")
      throw new Error("Only the verified Super Admin may approve their own license draft");
    if (data.decision === "APPROVE") {
      if (!grant.window_start || !grant.window_end)
        throw new Error("License validity window is missing. Record verified start and end dates before legal approval.");
      const windowStart = new Date(grant.window_start).getTime();
      const windowEnd = new Date(grant.window_end).getTime();
      if (!Number.isFinite(windowStart) || !Number.isFinite(windowEnd) || windowEnd <= windowStart)
        throw new Error("License validity window is invalid. Verify the start and end dates before legal approval.");
      if (windowEnd <= Date.now()) throw new Error("License has expired");
    }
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

