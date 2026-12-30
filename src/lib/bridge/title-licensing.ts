import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, hasPermission, canReadTitle, canOperateOnTitle, canReadLegalReviewData, canReadQcReviewData, sharesStudioOrganization, type Actor } from "./rbac";
import { hasVerifiedMasterAndArtwork } from "./asset-roles";
import { loadTitle } from "./titles";
import { APPROVED_LOOP_TVOD_TITLE_IDS, autoDocumentReference, loopLicenseInput } from "./workflow-policy";
import { bridgeEnv } from "./env";
import { resolveBridgeCanonicalOrigin } from "./origin";

const DEFAULT_DIGITAL_LICENSE = {
  scope: "DIGITAL_DISTRIBUTION",
  exclusivity: "NON_EXCLUSIVE",
  revenueSharePercent: 80,
  
  agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
} as const;

// The same non-exclusive 80/20 TVOD licence the desk already uses for Jananam.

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
  // Serialize proposal creation against owner reassignment (same title row lock).
  await tx`select id from bridge_titles where id = ${data.titleId} for update`;
  const [title] = await tx<{
    name: string;
    owner_user_id: string;
    owner_account_type: string;
    owner_organization_id: string | null;
    status: string;
    submission_type: string | null;
  }>`select name,owner_user_id,owner_account_type,owner_organization_id,status,submission_type from bridge_titles where id=${data.titleId} for update`;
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
  if (new Date(data.windowEnd) <= new Date() || new Date(data.windowEnd) <= new Date(data.windowStart))
    throw new Error("License window must be in the future and end after its start");
  if (data.exclusivity !== DEFAULT_DIGITAL_LICENSE.exclusivity)
    throw new Error("The fast digital licence template is non-exclusive only");
  if (!APPROVED_LOOP_TVOD_TITLE_IDS.has(data.titleId))
    throw new Error("The approved 80:20 TVOD template is limited to the three production films");
  if (data.rightsOwnerSharePct !== 80 || data.distributorSharePct !== 20)
    throw new Error("Jananam's approved split is 80% rights holder / 20% Crayons Loop");
  const [pending] = await tx<{ exists: boolean }>`select exists(
    select 1 from bridge_title_licenses
    where title_id=${data.titleId} and status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED','APPROVED','AUTHORIZED','SUSPENDED')
  ) as exists`;
  if (pending?.exists)
    throw new Error("A Loop licence proposal/licence is already open for this title — nothing new was sent");
  const start = new Date(data.windowStart);
  const end = new Date(data.windowEnd);
  const termYears = (end.getTime() - start.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(termYears) || termYears <= 0) throw new Error("A valid agreement term is required");
  const [grant] = await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,${JSON.stringify(data.languages)}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${data.windowStart},${data.windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([{
        agreementReference: data.agreementReference ?? autoDocumentReference("AGR", title.name, data.titleId),
        ownershipReference: data.ownershipReference ?? autoDocumentReference("OWN", title.name, data.titleId),
        template: DEFAULT_DIGITAL_LICENSE,
        commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: DEFAULT_DIGITAL_LICENSE.agreementVersion }, 
        ownerAcceptanceRequired: true,
      }])}::jsonb,'DRAFT',${actor.userId}) returning id`;
  const [license] = await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent,
    approved_rights_model,approved_term_type,approved_third_party_distribution_policy
  ) values (
    ${data.titleId},${grant.id},${title.owner_user_id},'PENDING_OWNER_ACCEPTANCE',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',80,${termYears},${data.windowStart},${data.windowEnd},
    ${DEFAULT_DIGITAL_LICENSE.agreementVersion},${actor.userId},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',80,20,
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED'
  ) returning id`;
  await notifyTitleOwner(tx, {
    titleId: data.titleId,
    eventKey: `title-license:${license.id}:owner-acceptance`,
    category: "LICENSING",
    title: "Digital licence proposed",
    message: "Bridge has prepared a non-exclusive digital TVOD licence proposal with 80% rights-holder share and 20% Crayons Loop share of eligible TVOD receipts, subject to the executed agreement's definition of Net Receipts and applicable tax, refund and payment-fee adjustments. Review the exact title, destination, rights, territory, language, term and commercial terms. Accept only if authorized to bind the rights owner. Bridge approval remains separate.",
    targetPath: `/title/${data.titleId}?tab=licensing`,
  });
  await audit(tx, actor.userId, data.titleId, "license.digital_draft_created", {
    grantId: grant.id, licenseId: license.id, template: DEFAULT_DIGITAL_LICENSE,
    ownerAcceptanceRequired: true,
  });
  return { grantId: grant.id, licenseId: license.id, status: "PENDING_OWNER_ACCEPTANCE" as const };
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export const submitLoopLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(loopLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    let result;
    try {
      result = await sql.transaction((tx) => saveLoopLicense(tx, actor, data));
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/bridge_title_licenses|check constraint|violates/i.test(message)) {
        // Keep the real constraint name visible (server log + message) so a
        // production schedule mismatch is diagnosable instead of generic.
        console.error("submitLoopLicense schedule failure:", message);
        const constraint = message.match(/constraint "([^"]+)"/)?.[1];
        throw new Error(`The licence proposal could not be created because its agreement schedule was incomplete${constraint ? ` (${constraint})` : ""}. Nothing was sent to the owner — apply the Licence schedule database update, then retry.`);
      }
      throw error;
    }
    // The in-app bridge_notifications entry is written inside the
    // transaction (notifyTitleOwner). Also email the registered owner so
    // they actually receive the proposal and can accept it themselves in
    // their private dashboard. Best-effort: the proposal + notification
    // already exist if SMTP is unavailable, and that is reported honestly.
    let ownerEmailSent = false;
    try {
      const [owner] = await sql<{ email: string; display_name: string | null; title_name: string }>`
        select p.email, p.display_name, t.name as title_name
        from bridge_titles t
        join bridge_profiles p on p.user_id = t.owner_user_id
        where t.id = ${data.titleId} limit 1`;
      if (owner?.email) {
        const origin = resolveBridgeCanonicalOrigin(bridgeEnv.appUrl());
        const text = `Hello ${owner.display_name ?? "Cinema Owner"},\n\nBridge has prepared a digital TVOD licence proposal for ${owner.title_name} (non-exclusive, 80% rights-holder share / 20% Crayons Loop share).\n\nSign in to your private Crayons Bridge dashboard, review the exact terms, and accept only if you are authorized to bind the rights owner:\n${origin}/title/${data.titleId}?tab=licensing\n\nBridge approval remains separate after your acceptance.\n`;
        const { sendBridgeMail } = await import("./mail.server");
        await sendBridgeMail({
          to: owner.email,
          subject: `Licence proposal awaiting your acceptance: ${owner.title_name}`,
          text,
          html: `<p>${escapeHtml(text).replaceAll("\n", "<br>")}</p>`,
        });
        ownerEmailSent = true;
      }
    } catch {
      ownerEmailSent = false;
    }
    return { ...result, ownerEmailSent };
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
  agreementVersion: z.literal(DEFAULT_DIGITAL_LICENSE.agreementVersion),
});

export async function acceptDigitalLicense(tx: Sql, actor: Actor, data: z.infer<typeof acceptLicenseInput>) {
  data = acceptLicenseInput.parse(data);
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string; agreement_version: string;
  }>`select id,title_id,owner_user_id,status,agreement_version from bridge_title_licenses where id=${data.licenseId} for update`;
  if (!lic || lic.owner_user_id !== actor.userId || lic.agreement_version !== data.agreementVersion)
    throw new Error("Licence not found for this owner or agreement version");
  if (lic.status !== "PENDING_OWNER_ACCEPTANCE") throw new Error("Licence is not awaiting owner acceptance");
  const [snapshot] = await tx<{ revenue_share_percent: number; scope: string; exclusivity: string; evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> }>`select l.revenue_share_percent,l.scope,l.exclusivity,g.evidence from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id where l.id=${lic.id} for update`;
  const terms = snapshot?.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
  if (snapshot?.scope !== "DIGITAL_DISTRIBUTION" || snapshot?.exclusivity !== "NON_EXCLUSIVE" ||
      Number(snapshot?.revenue_share_percent) !== 80 || terms?.rightsOwnerSharePct !== 80 ||
      terms?.distributorSharePct !== 20 || terms?.exploitationModel !== "TVOD" ||
      terms?.agreementVersion !== lic.agreement_version)
    throw new Error("Owner acceptance requires the exact immutable 80:20 non-exclusive TVOD agreement snapshot");
  await tx`update bridge_title_licenses set status='OWNER_ACCEPTED',owner_accepted_at=now(),owner_accepted_by=${actor.userId},updated_at=now() where id=${lic.id}`;
  await notifyTitleOwner(tx, {
    titleId: lic.title_id,
    eventKey: `title-license:${lic.id}:owner-accepted`,
    category: "LICENSING",
    title: "Licence acceptance recorded",
    message: "Your acceptance has been recorded. Bridge will complete its independent rights and publication review.",
    targetPath: `/title/${lic.title_id}?tab=licensing`,
  });
  // Backend automation: notify every Super Admin in-app on owner acceptance
  // so legal approval can proceed without manual informing.
  await tx`
    insert into bridge_notifications(
      event_key, recipient_user_id, category, title, message, target_path, source_type, source_id
    )
    select ${`title-license:${lic.id}:owner-accepted-admin:`} || user_id,
           user_id, 'LICENSING', 'Owner accepted licence — legal approval next',
           'The cinema owner accepted the digital TVOD licence proposal. An independent Legal Reviewer must assess the executed agreement and chain of title. Super Admin final authorization follows only after both assessments are accepted.',
           ${`/title/${lic.title_id}?tab=licensing`}, 'bridge_title', ${lic.title_id}
    from bridge_profiles
    where internal_role = 'super_admin'
    on conflict (event_key) do nothing`;
  await audit(tx, actor.userId, lic.title_id, "license.owner_accepted", { licenseId: lic.id, agreementVersion: lic.agreement_version });
  return { status: "OWNER_ACCEPTED" as const };
}

export const acceptBridgeDigitalLicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(acceptLicenseInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    // Founder dual-capability (independent_creator + super_admin) may accept
    // as the registered owner; acceptDigitalLicense still requires
    // lic.owner_user_id === actor.userId. Other internal roles may not.
    const founderDualCapability =
      actor.internalRole === "super_admin" && actor.accountType === "independent_creator";
    if (!actor.emailVerified || (actor.internalRole && !founderDualCapability))
      throw new Error("Only the verified title owner may accept this licence");
    return (await getSql()).transaction((tx) => acceptDigitalLicense(tx, actor, data));
  });

const legalEvidenceReviewInput = z.object({
  titleId: z.string().min(8),
  documentId: z.string().min(8),
  decision: z.enum(["ACCEPTED_AS_EVIDENCE", "REQUEST_CHANGES", "REJECTED_AS_EVIDENCE"]),
  reason: z.string().trim().min(8).max(2000),
  // Explicit confirmation that the reviewer inspected the actual document.
  reviewedConfirmation: z.literal(true),
});

/**
 * Records a legal evidence review for a verified, title-linked creator
 * document. This is the missing writer for bridge_legal_evidence_reviews:
 * approveDigitalLicense requires an ACCEPTED_AS_EVIDENCE row for the
 * executed agreement, but previously no UI/server action could create one.
 * The DB trigger still enforces reviewer independence (document owner /
 * creator cannot review their own document) and append-only records.
 */
export async function recordLegalEvidenceReview(
  tx: Sql,
  actor: Actor,
  data: z.infer<typeof legalEvidenceReviewInput>,
) {
  data = legalEvidenceReviewInput.parse(data);
  // A Legal assessment is a separate role from Super Admin final authorization.
  // Super Admin must never create an independent Legal evidence decision.
  if (!actor.emailVerified || actor.internalRole !== "legal_reviewer")
    throw new Error("Only a verified Legal Reviewer may record an independent evidence assessment");
  const [reviewer] = await tx<{ user_id: string; account_type: string; organization_id: string | null }>`
    select user_id, account_type, organization_id from bridge_profiles
    where user_id = ${actor.userId}
      and internal_role = 'legal_reviewer'
      and email_verified = true
    limit 1`;
  if (!reviewer || reviewer.account_type !== "independent_creator" || reviewer.organization_id)
    throw new Error("The Legal Reviewer must be a verified, unaffiliated independent account");
  const [assignment] = await tx<{ id: string }>`
    select id from bridge_title_legal_reviewer_assignments
    where title_id = ${data.titleId}
      and reviewer_user_id = ${actor.userId}::text
      and reviewer_role = 'LEGAL'
      and status = 'ACTIVE'
      and revoked_at is null
    limit 1`;
  if (!assignment)
    throw new Error("An active title-specific Legal Reviewer assignment is required");
  const [document] = await tx<{ id: string; evidence_type: string; owner_user_id: string; owner_organization_id: string | null; created_by: string; title_owner_user_id: string; title_owner_account_type: string; title_owner_organization_id: string | null }>`
    select d.id, dl.evidence_type, d.owner_user_id, d.owner_organization_id, d.created_by, t.owner_user_id as title_owner_user_id,
      t.owner_account_type as title_owner_account_type, t.owner_organization_id as title_owner_organization_id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id = d.id and dl.title_id = ${data.titleId}
    join bridge_titles t on t.id = dl.title_id
    where d.id = ${data.documentId} and d.status = 'VERIFIED' and d.revoked_at is null
    limit 1`;
  if (!document)
    throw new Error("Verified document linked to this title was not found");
  const belongsToTitleOwner = document.owner_user_id === document.title_owner_user_id ||
    (document.title_owner_account_type === "studio" && document.owner_organization_id === document.title_owner_organization_id);
  if (!belongsToTitleOwner)
    throw new Error("The linked document does not belong to this title owner or Studio organization");
  if (
    document.owner_user_id === actor.userId ||
    document.created_by === actor.userId ||
    document.title_owner_user_id === actor.userId ||
    (reviewer.organization_id && reviewer.organization_id === document.title_owner_organization_id)
  )
    throw new Error("A title owner or affiliated document owner cannot independently review this evidence");
  const [review] = await tx<{ id: string }>`
    insert into bridge_legal_evidence_reviews
      (title_id, source_kind, document_id, decision, reason, reviewer_user_id, reviewer_role)
    values (${data.titleId}, 'creator_document', ${data.documentId}, ${data.decision},
      ${data.reason}, ${actor.userId}, 'LEGAL')
    returning id`;
  await audit(tx, actor.userId, data.titleId, "legal.evidence_reviewed", {
    documentId: data.documentId,
    evidenceType: document.evidence_type,
    decision: data.decision,
    reason: data.reason,
    actedAsRole: "legal_reviewer",
    internalRole: actor.internalRole,
  });
  return { reviewId: review.id, decision: data.decision };
}

export const recordBridgeLegalEvidenceReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(legalEvidenceReviewInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => recordLegalEvidenceReview(tx, actor, data));
  });

const approveLicenseInput = z.object({
  licenseId: z.string().uuid(),
  note: z.string().trim().min(8).max(2000),
  // Solo-operator mode: legal approval is always a separate explicit action.
  // The approver must confirm they reviewed the executed agreement and chain
  // of title, even when the same Super Admin created the draft.
  legalConfirmation: z.literal(true),
  // Explicitly opt into the Solo-Operator Rule; otherwise independent
  // assigned Legal Reviewer assessments remain mandatory.
  soloOperatorLegalMode: z.boolean().default(false),
});

export async function approveDigitalLicense(tx: Sql, actor: Actor, data: z.infer<typeof approveLicenseInput>) {
  data = approveLicenseInput.parse(data);
  if (!actor.emailVerified || actor.internalRole !== "super_admin")
    throw new Error("Only a verified Super Admin may perform final licence authorization");
  const [lic] = await tx<{
    id: string; title_id: string; owner_user_id: string; rights_grant_id: string;
    status: string; effective_at: string; expires_at: string; created_by: string; agreement_version: string; title_status: string; agreement_document_id: string | null;
    title_owner_user_id: string; title_owner_account_type: string; title_owner_organization_id: string | null;
  }>`select l.id,l.title_id,l.owner_user_id,l.rights_grant_id,l.status,l.effective_at,l.expires_at,l.created_by,l.agreement_version,l.agreement_document_id,t.status as title_status,t.owner_user_id as title_owner_user_id,t.owner_account_type as title_owner_account_type,t.owner_organization_id as title_owner_organization_id
    from bridge_title_licenses l join bridge_titles t on t.id=l.title_id
    where l.id=${data.licenseId} for update of l,t`;
  if (!lic || lic.status !== "OWNER_ACCEPTED") throw new Error("Owner acceptance is required before legal approval");
  if (!APPROVED_LOOP_TVOD_TITLE_IDS.has(lic.title_id))
    throw new Error("This approved 80:20 TVOD licence flow is limited to the three production films");
  if (lic.title_status !== "RIGHTS_REVIEW")
    throw new Error("The title must remain in RIGHTS_REVIEW until this legal approval");
  // Super Admin is the final authorization authority, not the Legal assessor.
  // The independent title-assigned Legal Reviewer must have accepted both
  // required documents before this separate final action can proceed.
  const sameOperator = lic.created_by === actor.userId;
  // Founder-approved Solo-Operator Rule: one verified Super Admin may perform
  // Legal assessment and final authorization. Audit records one real actor in
  // two acting capacities; no independent reviewer identity is fabricated.
  const soloOperatorLegalMode = data.soloOperatorLegalMode === true;
  const licenceStart = new Date(lic.effective_at);
  const licenceEnd = new Date(lic.expires_at);
  if (!lic.effective_at || !Number.isFinite(licenceStart.getTime()) || licenceStart > new Date())
    throw new Error("Licence effective date is missing or has not started");
  if (!Number.isFinite(licenceEnd.getTime()) || licenceEnd <= new Date())
    throw new Error("Licence term has expired");
  const [grant] = await tx<{
    status: string;
    evidence: Array<{
      documentId?: string;
      type?: string;
      agreementReference?: string;
      ownershipReference?: string;
      language?: string;
    }>;
    window_start: string;
    window_end: string;
    territories: string[];
    languages: string[];
  }>`select status,evidence,window_start,window_end,territories,languages from bridge_rights_grants where id=${lic.rights_grant_id} and title_id=${lic.title_id} for update`;
  if (!grant || grant.status !== "DRAFT") throw new Error("Rights grant is not an approvable draft");
  // Verified title-linked documents may be attached to the draft for traceability.
  // This step never creates or substitutes an independent Legal assessment.
  // A recorded/attached document is never substituted: if the licence's
  // signed agreement is unavailable or revoked, approval stops plainly.
  const findVerifiedDocument = async (
    evidenceTypes: string[],
    preferredIds: Array<string | null | undefined>,
  ) => {
    const preferred = preferredIds.filter((id): id is string => Boolean(id));
    const [document] = await tx<{ id: string; file_name: string; latest_decision: string | null }>`
      select d.id, d.file_name,
        (select r.decision from bridge_legal_evidence_reviews r
          where r.title_id=${lic.title_id} and r.source_kind='creator_document'
            and r.document_id=d.id
          order by r.reviewed_at desc, r.id desc limit 1) as latest_decision
      from bridge_creator_documents d
      join bridge_title_document_links dl on dl.document_id=d.id and dl.title_id=${lic.title_id}
      where dl.evidence_type=any(${evidenceTypes}::text[])
        and d.document_type=any(${evidenceTypes}::text[])
        and d.status='VERIFIED' and d.revoked_at is null
        and (
          d.owner_user_id=${lic.title_owner_user_id}
          or (${lic.title_owner_account_type}='studio' and d.owner_organization_id=${lic.title_owner_organization_id})
        )
        and (${preferred.length === 0} or d.id=any(${preferred}::text[]))
      order by d.verified_at desc nulls last
      limit 1`;
    return document ?? null;
  };
  const evidenceNow = Array.isArray(grant.evidence) ? [...grant.evidence] : [];
  const attachedIds = (type: string) =>
    evidenceNow.filter((entry) => entry.type === type && entry.documentId).map((entry) => entry.documentId as string);
  const agreementDoc = await findVerifiedDocument(
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"],
    [lic.agreement_document_id, ...attachedIds("EXECUTED_DISTRIBUTION_AGREEMENT")],
  );
  if (!agreementDoc)
    throw new Error("Signed agreement document is missing. The owner must sign the agreement first — then Approve works in one click.");
  const ownershipDoc = await findVerifiedDocument(
    ["OWNERSHIP_CHAIN_OF_TITLE"],
    attachedIds("OWNERSHIP_CHAIN_OF_TITLE"),
  );
  if (!ownershipDoc)
    throw new Error("Chain-of-title document is missing. Ask the owner to upload it — then Approve works in one click.");
  const autoAttach = async (
    document: { id: string; file_name: string; latest_decision: string | null },
    type: "EXECUTED_DISTRIBUTION_AGREEMENT" | "OWNERSHIP_CHAIN_OF_TITLE",
  ) => {
    if (!evidenceNow.some((entry) => entry.documentId === document.id && entry.type === type)) {
      evidenceNow.push({
        type,
        documentId: document.id,
        ...(type === "OWNERSHIP_CHAIN_OF_TITLE"
          ? { ownershipReference: document.id }
          : { agreementReference: document.id }),
        fileName: document.file_name,
        verificationStatus: soloOperatorLegalMode
          ? "DOCUMENT_VERIFIED_SOLO_OPERATOR_LEGAL_REVIEWED"
          : "DOCUMENT_VERIFIED_LEGAL_REVIEW_ACCEPTED",
        legalAssessmentSource: soloOperatorLegalMode ? "super_admin_solo_operator" : "assigned_legal_reviewer",
        source: "bridge_creator_documents",
        recorded_at: new Date().toISOString(),
      } as unknown as (typeof evidenceNow)[number]);
      await audit(tx, actor.userId, lic.title_id, "license.draft_evidence_attached", {
        grantId: lic.rights_grant_id,
        documentId: document.id,
        evidenceType: type,
        automatic: true,
        duringLegalApproval: true,
      });
    }
    if (!soloOperatorLegalMode && document.latest_decision !== "ACCEPTED_AS_EVIDENCE") {
      throw new Error(
        "Independent Legal Reviewer assessment is required before Super Admin final authorization.",
      );
    }
  };
  await autoAttach(agreementDoc, "EXECUTED_DISTRIBUTION_AGREEMENT");
  await autoAttach(ownershipDoc, "OWNERSHIP_CHAIN_OF_TITLE");
  const assertIndependentAssessment = async (documentId: string) => {
    const [assessment] = await tx<{ id: string }>`
      select latest.id
      from (
        select r.id, r.title_id, r.document_id, r.decision, r.reviewer_user_id, r.reviewer_role
        from bridge_legal_evidence_reviews r
        where r.title_id = ${lic.title_id}
          and r.source_kind = 'creator_document'
          and r.document_id = ${documentId}
        order by r.reviewed_at desc, r.id desc
        limit 1
      ) latest
      join bridge_profiles p on p.user_id = latest.reviewer_user_id
      join bridge_title_legal_reviewer_assignments a
        on a.title_id = latest.title_id
        and a.reviewer_user_id = latest.reviewer_user_id
        and a.reviewer_role = 'LEGAL'
        and a.status = 'ACTIVE'
        and a.revoked_at is null
      where latest.decision = 'ACCEPTED_AS_EVIDENCE'
        and latest.reviewer_role = 'LEGAL'
        and p.internal_role = 'legal_reviewer'
        and p.email_verified = true
        and p.account_type = 'independent_creator'
        and p.organization_id is null
        and latest.reviewer_user_id <> ${actor.userId}::text
      limit 1`;
    if (!assessment)
      throw new Error("The latest evidence decision must be an ACCEPTED_AS_EVIDENCE assessment by the independently assigned, verified Legal Reviewer.");
  };
  if (!soloOperatorLegalMode) {
    await assertIndependentAssessment(agreementDoc.id);
    await assertIndependentAssessment(ownershipDoc.id);
  }
  await tx`update bridge_rights_grants set evidence=${JSON.stringify(evidenceNow)}::jsonb
    where id=${lic.rights_grant_id} and status='DRAFT'`;
  grant.evidence = evidenceNow;
  const grantEvidence = evidenceNow;
  if (
    !grantEvidence.some((entry) => entry.agreementReference?.trim()) ||
    !grantEvidence.some((entry) => entry.ownershipReference?.trim())
  )
    throw new Error(
      "Executed agreement and ownership/chain-of-title references are required before legal approval",
    );
  // A Telugu distribution scope needs a separately linked Telugu-specific
  // rights confirmation. A title-wide Malayalam case or generic agreement
  // cannot silently authorize Telugu exploitation.
  const needsTeluguEvidence = (grant.languages ?? []).some((language) =>
    ["telugu", "all", "all_languages", "*"].includes(language.trim().toLowerCase())
  );
  let languageSpecificEvidenceRefs: string[] = [];
  if (needsTeluguEvidence) {
    const teluguEvidence = grantEvidence.find((entry) =>
      entry.type === "TELUGU_RIGHTS_CONFIRMATION" &&
      entry.language?.trim().toLowerCase() === "telugu" &&
      entry.documentId
    );
    if (!teluguEvidence?.documentId)
      throw new Error("Telugu clearance is blocked: attach a verified Telugu-specific rights confirmation to this grant.");
    const [teluguDocument] = await tx<{ id: string }>`select d.id
      from bridge_creator_documents d
      join bridge_title_document_links dl on dl.document_id=d.id and dl.title_id=${lic.title_id}
      where d.id=${teluguEvidence.documentId}
        and dl.evidence_type='OTHER' and d.document_type='OTHER'
        and d.status='VERIFIED' and d.revoked_at is null
        and (d.owner_user_id=${lic.title_owner_user_id}
          or (${lic.title_owner_account_type}='studio' and d.owner_organization_id=${lic.title_owner_organization_id}))
      limit 1`;
    if (!teluguDocument)
      throw new Error("Telugu clearance is blocked: the Telugu-specific rights confirmation must be verified, title-linked and owned by this title owner.");
    if (!soloOperatorLegalMode) await assertIndependentAssessment(teluguDocument.id);
    languageSpecificEvidenceRefs = [teluguDocument.id];
  }
  if (!(new Date(grant.window_start) < new Date(grant.window_end)))
    throw new Error("Rights grant window must end after it starts");
  if (!Array.isArray(grant.territories) || !grant.territories.length ||
      !Array.isArray(grant.languages) || !grant.languages.length)
    throw new Error("Explicit territory and language scope is mandatory before legal clearance");
  const [scopeConflict] = await tx<{ conflict: boolean }>`select exists(
    select 1 from bridge_rights_grants other
    where other.title_id=${lic.title_id} and other.id<>${lic.rights_grant_id}
      and other.status in ('DRAFT','VALID')
      and coalesce(other.window_start,'-infinity'::timestamptz) < coalesce(${grant.window_end},'infinity'::timestamptz)
      and coalesce(other.window_end,'infinity'::timestamptz) > coalesce(${grant.window_start},'-infinity'::timestamptz)
      and exists (
        select 1 from jsonb_array_elements_text(coalesce(other.territories,'[]'::jsonb)) ot(value)
        where ot.value in ('WORLDWIDE','*')
          or ot.value in (select jsonb_array_elements_text(coalesce((select territories from bridge_rights_grants where id=${lic.rights_grant_id}),'[]'::jsonb)))
          or exists (select 1 from jsonb_array_elements_text(coalesce((select territories from bridge_rights_grants where id=${lic.rights_grant_id}),'[]'::jsonb)) ct(value) where ct.value in ('WORLDWIDE','*'))
      )
      and exists (
        select 1 from jsonb_array_elements_text(coalesce(other.languages,'[]'::jsonb)) ol(value)
        where ol.value in ('ALL','ALL_LANGUAGES','*')
          or ol.value in (select jsonb_array_elements_text(coalesce((select languages from bridge_rights_grants where id=${lic.rights_grant_id}),'[]'::jsonb)))
          or exists (select 1 from jsonb_array_elements_text(coalesce((select languages from bridge_rights_grants where id=${lic.rights_grant_id}),'[]'::jsonb)) cl(value) where cl.value in ('ALL','ALL_LANGUAGES','*'))
      )
  ) as conflict`;
  if (scopeConflict?.conflict) throw new Error("Overlapping territory/language rights grant exists for this effective window; legal clearance is blocked.");
  const attachedAgreementIds = (grant.evidence ?? [])
    .filter((entry) => entry.type === "EXECUTED_DISTRIBUTION_AGREEMENT" && entry.documentId)
    .map((entry) => entry.documentId as string);
  const [agreementDocument] = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id and dl.title_id=${lic.title_id}
    where dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
      and d.document_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
      and d.status='VERIFIED' and d.revoked_at is null
      and (d.id=${lic.agreement_document_id} or d.id=any(${attachedAgreementIds}::text[]))
      and (${soloOperatorLegalMode} or (
        select r.decision from bridge_legal_evidence_reviews r
        where r.title_id=${lic.title_id} and r.source_kind='creator_document'
          and r.document_id=d.id
        order by r.reviewed_at desc, r.id desc limit 1
      ) = 'ACCEPTED_AS_EVIDENCE')
    order by d.verified_at desc nulls last limit 1`;
  if (!agreementDocument)
    throw new Error("Signed agreement document could not be verified. Check the signed agreement, then Approve again.");
  // Auto-generated references never substitute for documents: a verified
  // ownership / chain-of-title document, accepted as legal evidence, is
  // also required before the grant can become VALID.
  const attachedOwnershipIds = (grant.evidence ?? [])
    .filter((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)
    .map((entry) => entry.documentId as string);
  const [ownershipDocument] = await tx<{ id: string }>`select d.id
    from bridge_creator_documents d
    join bridge_title_document_links dl on dl.document_id=d.id and dl.title_id=${lic.title_id}
    where dl.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
      and d.document_type='OWNERSHIP_CHAIN_OF_TITLE'
      and d.status='VERIFIED' and d.revoked_at is null
      and d.id=any(${attachedOwnershipIds}::text[])
      and (${soloOperatorLegalMode} or (
        select r.decision from bridge_legal_evidence_reviews r
        where r.title_id=${lic.title_id} and r.source_kind='creator_document'
          and r.document_id=d.id
        order by r.reviewed_at desc, r.id desc limit 1
      ) = 'ACCEPTED_AS_EVIDENCE')
    order by d.verified_at desc nulls last limit 1`;
  if (!ownershipDocument)
    throw new Error("Chain-of-title document could not be verified. Check the document, then Approve again.");
  await tx`update bridge_rights_grants set status='VALID' where id=${lic.rights_grant_id}`;
  await tx`update bridge_title_licenses set status='APPROVED',approved_at=now(),approved_by=${actor.userId},updated_at=now(),
    approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
    approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
    agreement_document_id=${agreementDocument.id},
    rights_owner_share_percent=80,distributor_share_percent=20
    where id=${lic.id}`;
  await tx`insert into bridge_legal_cases(title_id,status,evidence,restrictions,reviewed_by,reviewed_at)
    values (${lic.title_id},'APPROVED',${JSON.stringify([{
      grantId:lic.rights_grant_id,licenseId:lic.id,agreementVersion:lic.agreement_version,note:data.note,
      performedBy:actor.userId,actingRole:soloOperatorLegalMode ? "legal_reviewer" : "super_admin_final_approver",
      finalAuthorizationRole:"super_admin",soloOperatorMode:soloOperatorLegalMode,
      sourceEvidenceRefs:[agreementDocument.id,ownershipDocument.id,...languageSpecificEvidenceRefs],
    }])}::jsonb,'[]'::jsonb,${actor.userId},now())`;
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
    licenseId: lic.id,
    grantId: lic.rights_grant_id,
    note: data.note,
    internalRole: actor.internalRole,
    actedAsRole: soloOperatorLegalMode ? "legal_reviewer" : "super_admin_final_approver",
    finalAuthorizationRole: "super_admin",
    soloOperatorMode: soloOperatorLegalMode,
    sourceEvidenceRefs: [agreementDocument.id, ownershipDocument.id, ...languageSpecificEvidenceRefs],
    independentLegalAssessmentRequired: !soloOperatorLegalMode,
    sameOperator,
    legalConfirmation: data.legalConfirmation,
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
    const founderDualCapability =
      actor.internalRole === "super_admin" && actor.accountType === "independent_creator";
    if ((actor.internalRole && !founderDualCapability) || !["studio", "independent_creator"].includes(actor.accountType))
      throw new Error("Forbidden");
    const title = await loadTitle(data.titleId);
    // Studio titles: verified members of same studio organisation may read
    // licence proposals (same rule as canReadTitle).
    if (!title || !canReadTitle(actor, title) || (title.ownerUserId !== actor.userId && !sharesStudioOrganization(actor, title)))
      throw new Error("Not found");
    const sql = await getSql();
    const rows = await sql<{
      id: string; status: string; scope: string; exclusivity: string;
      revenue_share_percent: number; term_years: number;
      effective_at: string | Date; expires_at: string | Date;
      owner_accepted_at: string | Date | null; agreement_version: string;
      rights_grant_id: string; territories: string[]; languages: string[];
      chain_of_title_owner_action_required: boolean;
    }>`select l.id,l.status,l.scope,l.exclusivity,l.revenue_share_percent,l.term_years,
      l.effective_at,l.expires_at,l.owner_accepted_at,l.agreement_version,l.rights_grant_id,
      g.territories,g.languages,
      (l.status='OWNER_ACCEPTED' and not exists (
        select 1 from bridge_title_document_links dl
        join bridge_creator_documents d on d.id=dl.document_id
        left join lateral (
          select r.decision from bridge_legal_evidence_reviews r
          where r.title_id=l.title_id and r.source_kind='creator_document' and r.document_id=d.id
          order by r.reviewed_at desc,r.id desc limit 1
        ) latest_review on true
        where dl.title_id=l.title_id
          and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
          and d.document_type='OWNERSHIP_CHAIN_OF_TITLE'
          and d.status='VERIFIED' and d.revoked_at is null
          and coalesce(latest_review.decision,'PENDING') not in ('REQUEST_CHANGES','REJECTED_AS_EVIDENCE')
      )) as chain_of_title_owner_action_required
      from bridge_title_licenses l join bridge_rights_grants g on g.id=l.rights_grant_id
      where l.title_id=${data.titleId} and l.owner_user_id=${title.ownerUserId}
      order by l.updated_at desc,l.created_at desc limit 20`;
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
  // Required for Super Admin final authorization after independent Legal
  // evidence assessments. Optional in the schema so QC / REJECT calls are unaffected.
  legalConfirmation: z.boolean().optional(),
});

export async function reviewWorkflow(tx: Sql, actor: Actor, data: z.infer<typeof reviewInput>) {
  data = reviewInput.parse(data);
  if (data.stage === "LEGAL" && (!actor.emailVerified || actor.internalRole !== "super_admin")) {
    throw new Error("Only a verified Super Admin may perform final rights authorization after independent Legal assessment");
  }
  assertPermission(actor, data.stage === "QC" ? "title.qc_review" : "title.rights_review");
  const [title] = await tx<{
    status: string;
    master_key: string | null;
    poster_key: string | null;
    owner_user_id: string;
    owner_account_type: string;
    owner_organization_id: string | null;
  }>`select status,master_key,poster_key,owner_user_id,owner_account_type,owner_organization_id from bridge_titles where id=${data.titleId} for update`;
  if (!title) throw new Error("Not found");
  let sameOperator = false;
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
    if (data.decision === "APPROVE" && data.legalConfirmation !== true)
      throw new Error(
        "Explicit final authorization confirmation is required after independent Legal assessment of the executed agreement and chain of title",
      );
    if (!data.grantId) throw new Error("Select a license draft");
    const [grant] = await tx<{
      status: string;
      window_start: string;
      window_end: string;
      created_by: string;
      evidence: Array<{ agreementReference?: string; ownershipReference?: string; documentId?: string; type?: string }>;
    }>`select status,window_start,window_end,created_by,evidence from bridge_rights_grants where id=${data.grantId} and title_id=${data.titleId} for update`;
    if (!grant || grant.status !== "DRAFT") throw new Error("License draft is unavailable");
    sameOperator = grant.created_by === actor.userId;
    const [linkedLicense] = await tx<{ status: string }>`select status from bridge_title_licenses where rights_grant_id=${data.grantId} order by created_at desc limit 1 for update`;
    if (linkedLicense) {
      if (linkedLicense.status !== "OWNER_ACCEPTED" && data.decision === "APPROVE")
        throw new Error("Owner acceptance is required before legal approval");
      throw new Error(
        "This grant is linked to a title licence; use the Super Admin final authorization card after independent Legal assessment",
      );
    }
    if (grant.created_by === actor.userId && actor.internalRole !== "super_admin")
      throw new Error("Only the verified Super Admin may approve their own license draft");
    if (data.decision === "APPROVE") {
      const grantEvidence = Array.isArray(grant.evidence) ? grant.evidence : [];
      if (
        !grantEvidence.some((entry) => entry.agreementReference?.trim()) ||
        !grantEvidence.some((entry) => entry.ownershipReference?.trim())
      )
        throw new Error(
          "Executed agreement and ownership/chain-of-title references are required before final authorization",
        );
      const agreementDocumentIds = grantEvidence
        .filter((entry) => ["EXECUTED_DISTRIBUTION_AGREEMENT", "FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(entry.type ?? "") && entry.documentId)
        .map((entry) => entry.documentId as string);
      const ownershipDocumentIds = grantEvidence
        .filter((entry) => entry.type === "OWNERSHIP_CHAIN_OF_TITLE" && entry.documentId)
        .map((entry) => entry.documentId as string);
      if (!agreementDocumentIds.length || !ownershipDocumentIds.length)
        throw new Error("Independent Legal Reviewer assessments require linked executed-agreement and chain-of-title documents");
      const assertIndependentAssessment = async (documentId: string, expectedTypes: string[]) => {
        const [document] = await tx<{ id: string }>`
          select d.id
          from bridge_creator_documents d
          join bridge_title_document_links dl
            on dl.document_id = d.id and dl.title_id = ${data.titleId}
          where d.id = ${documentId}
            and dl.evidence_type = any(${expectedTypes}::text[])
            and d.document_type = any(${expectedTypes}::text[])
            and d.status = 'VERIFIED' and d.revoked_at is null
            and (
              d.owner_user_id = ${title.owner_user_id}
              or (${title.owner_account_type} = 'studio' and d.owner_organization_id = ${title.owner_organization_id})
            )
          limit 1`;
        if (!document) throw new Error("A verified, title-linked executed agreement or chain-of-title document is missing");
        const [assessment] = await tx<{ id: string }>`
          select latest.id
          from (
            select r.id, r.title_id, r.document_id, r.decision, r.reviewer_user_id, r.reviewer_role
            from bridge_legal_evidence_reviews r
            where r.title_id = ${data.titleId}
              and r.source_kind = 'creator_document'
              and r.document_id = ${documentId}
            order by r.reviewed_at desc, r.id desc
            limit 1
          ) latest
          join bridge_profiles p on p.user_id = latest.reviewer_user_id
          join bridge_title_legal_reviewer_assignments a
            on a.title_id = latest.title_id
            and a.reviewer_user_id = latest.reviewer_user_id
            and a.reviewer_role = 'LEGAL'
            and a.status = 'ACTIVE'
            and a.revoked_at is null
          where latest.decision = 'ACCEPTED_AS_EVIDENCE'
            and latest.reviewer_role = 'LEGAL'
            and p.internal_role = 'legal_reviewer'
            and p.email_verified = true
            and p.account_type = 'independent_creator'
            and p.organization_id is null
            and latest.reviewer_user_id <> ${actor.userId}::text
          limit 1`;
        if (!assessment)
          throw new Error("The latest evidence decision must be accepted by the independently assigned, verified Legal Reviewer");
      };
      for (const documentId of agreementDocumentIds) {
        await assertIndependentAssessment(documentId, ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"]);
      }
      for (const documentId of ownershipDocumentIds) {
        await assertIndependentAssessment(documentId, ["OWNERSHIP_CHAIN_OF_TITLE"]);
      }
      if (!(new Date(grant.window_start) < new Date(grant.window_end)))
        throw new Error("License window must end after it starts");
      if (new Date(grant.window_end) <= new Date()) throw new Error("License has expired");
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
    {
      grantId: data.grantId ?? null,
      internalRole: actor.internalRole,
      actedAsRole: data.stage === "QC" ? "qc_reviewer" : "super_admin_final_approver",
      sameOperator,
      legalConfirmation: data.legalConfirmation ?? false,
    },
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

// Super Admin reminder: owner must supply the real documents. Backend
// notifies the owner in-app; references are auto-generated, never typed.
export const requestOwnerDocuments = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.license");
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const [title] = await tx<{ name: string }>`select name from bridge_titles where id=${data.titleId}`;
      if (!title) throw new Error("Title not found");
      const docs = await tx<{ evidence_type: string }>`
        select dl.evidence_type from bridge_title_document_links dl
        join bridge_creator_documents d on d.id=dl.document_id
        where dl.title_id=${data.titleId} and d.status='VERIFIED' and d.revoked_at is null`;
      const hasAgreement = docs.some((d) => ["FINISHED_FILM_AGREEMENT","DISTRIBUTION_AGREEMENT"].includes(d.evidence_type));
      const hasOwnership = docs.some((d) => d.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE");
      const missing = [
        ...(hasAgreement ? [] : ["executed agreement (signed distribution/licence agreement)"]),
        ...(hasOwnership ? [] : ["ownership / chain-of-title document (proof you hold the rights)"]),
      ];
      if (!missing.length) return { sent: false, missing, titleName: title.name };
      await notifyTitleOwner(tx, {
        titleId: data.titleId,
        eventKey: `owner-documents:${data.titleId}:${missing.length}:${new Date().toISOString().slice(0,10)}`,
        category: "LICENSING",
        title: "Documents needed for Loop publishing",
        message: `Bridge needs from you for ${title.name}: ${missing.join("; ")}. Sign the agreement draft Bridge sends you in your dashboard, and share the chain-of-title document with Bridge so it can be recorded in your document vault. Bridge cannot publish to Loop without these documents.`,
        targetPath: `/title/${data.titleId}?tab=licensing`,
      });
      await audit(tx, actor.userId, data.titleId, "license.owner_documents_requested", { missing });
      return { sent: true, missing, titleName: title.name };
    });
    let ownerEmailSent = false;
    if (result.sent) {
      try {
        const [owner] = await sql<{ email: string; display_name: string | null }>`
          select p.email, p.display_name from bridge_titles t
          join bridge_profiles p on p.user_id = t.owner_user_id
          where t.id = ${data.titleId} limit 1`;
        if (owner?.email) {
          const origin = resolveBridgeCanonicalOrigin(bridgeEnv.appUrl());
          const text = `Hello ${owner.display_name ?? "Cinema Owner"},\n\nBridge needs from you for ${result.titleName}: ${result.missing.join("; ")}.\n\nSign the agreement draft in your private Crayons Bridge dashboard and share the chain-of-title document:\n${origin}/title/${data.titleId}?tab=licensing\n`;
          const { sendBridgeMail } = await import("./mail.server");
          await sendBridgeMail({ to: owner.email, subject: `Documents needed for Loop publishing: ${result.titleName}`, text, html: `<p>${escapeHtml(text).replaceAll("\n", "<br>")}</p>` });
          ownerEmailSent = true;
        }
      } catch { ownerEmailSent = false; }
    }
    return { sent: result.sent, missing: result.missing, ownerEmailSent };
  });

// One-click owner reminder (Abijith, 2026-12-20): dashboard must show the
// exact next step and let Super Admin intimate the owner in one click —
// in-app notification + email from Bridge, plus a ready WhatsApp message
// (wa.me link when the owner's phone is on file, copy text otherwise).
// Backend decides what the owner is actually waiting on; nothing is typed.
export const remindTitleOwner = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    // Legal reviewers see the chain-of-title request card too, so the
    // reminder must work for them, not only title.license holders.
    if (!hasPermission(actor, "title.license") && !hasPermission(actor, "title.rights_review"))
      throw new Error("Forbidden");
    const sql = await getSql();
    const { buildOwnerReminder, whatsAppReminderUrl, OWNER_REMINDER_LABEL } =
      await import("./owner-reminder");
    const origin = resolveBridgeCanonicalOrigin(bridgeEnv.appUrl());
    const url = `${origin}/title/${data.titleId}?tab=licensing`;

    const result = await sql.transaction(async (tx) => {
      const [title] = await tx<{ name: string; owner_user_id: string }>`
        select name, owner_user_id from bridge_titles where id=${data.titleId}`;
      if (!title) throw new Error("Title not found");
      const [draft] = await tx<{ status: string }>`
        select status from bridge_agreement_drafts
        where title_id=${data.titleId} order by created_at desc limit 1`;
      const [license] = await tx<{ status: string }>`
        select status from bridge_title_licenses
        where title_id=${data.titleId} and status='PENDING_OWNER_ACCEPTANCE'
        order by created_at desc limit 1`;
      const docs = await tx<{ evidence_type: string }>`
        select dl.evidence_type from bridge_title_document_links dl
        join bridge_creator_documents d on d.id=dl.document_id
        where dl.title_id=${data.titleId} and d.status='VERIFIED' and d.revoked_at is null`;
      const missing = [
        ...(docs.some((d) => ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(d.evidence_type))
          ? [] : ["executed agreement (signed distribution/licence agreement)"]),
        ...(docs.some((d) => d.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE")
          ? [] : ["ownership / chain-of-title document (proof you hold the rights)"]),
      ];
      const action = draft?.status === "SENT"
        ? "sign-agreement" as const
        : license
          ? "accept-licence" as const
          : missing.length
            ? "upload-documents" as const
            : null;
      if (!action) return { sent: false as const, titleName: title.name };
      const [owner] = await tx<{ email: string; display_name: string | null; organization_name: string | null }>`
        select email, display_name, organization_name from bridge_profiles
        where user_id=${title.owner_user_id} limit 1`;
      const ownerName = owner?.organization_name || owner?.display_name || null;
      const copy = buildOwnerReminder({ titleName: title.name, ownerName, action, url, missing });
      await notifyTitleOwner(tx, {
        titleId: data.titleId,
        eventKey: `owner-reminder:${data.titleId}:${action}:${Date.now()}`,
        category: "LICENSING",
        title: `Action needed: ${title.name}`,
        message: `${OWNER_REMINDER_LABEL[action]}. Open your dashboard to finish this step — Bridge handles the next step after that.`,
        targetPath: `/title/${data.titleId}?tab=licensing`,
      });
      await audit(tx, actor.userId, data.titleId, "license.owner_reminded", { action });
      return {
        sent: true as const, action, titleName: title.name, ownerName,
        ownerEmail: owner?.email ?? null, ownerUserId: title.owner_user_id, copy,
      };
    });
    if (!result.sent) {
      return { sent: false, action: null, emailSent: false, whatsappUrl: null, whatsappText: "", ownerName: null };
    }
    let emailSent = false;
    if (result.ownerEmail) {
      try {
        const { sendBridgeMail } = await import("./mail.server");
        await sendBridgeMail({
          to: result.ownerEmail,
          subject: result.copy.subject,
          text: result.copy.text,
          html: `<p>${escapeHtml(result.copy.text).replaceAll("\n", "<br>")}</p>`,
        });
        emailSent = true;
      } catch { emailSent = false; }
    }
    let phone: string | null = null;
    try {
      const [org] = await sql<{ phone: string | null }>`
        select phone from bridge_organization_profiles where user_id=${result.ownerUserId} limit 1`;
      phone = org?.phone ?? null;
    } catch { phone = null; }
    return {
      sent: true,
      action: result.action,
      emailSent,
      whatsappUrl: whatsAppReminderUrl(phone, result.copy.whatsappText),
      whatsappText: result.copy.whatsappText,
      ownerName: result.ownerName,
    };
  });


/** Read-only canonical Legal Desk index; Legal Reviewers see assigned titles only. */
export const getLegalDeskOverview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({}))
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin" && actor.internalRole !== "legal_reviewer")
      throw new Error("Legal Desk access required");
    const sql = await getSql();
    const rows = await sql<{
      id: string; name: string; status: string; language: string;
      license_id: string | null; license_status: string | null; rights_grant_id: string | null;
      license_effective_at: string | Date | null; license_expires_at: string | Date | null;
      owner_accepted_at: string | Date | null;
      qc_status: string | null; qc_reviewed_at: string | Date | null;
      grants: Array<{
        id: string; status: string; territories: string[]; languages: string[];
        windowStart: string | null; windowEnd: string | null; exclusivity: string;
        evidence: Array<{ type?: string; language?: string; documentId?: string }>;
      }>;
      documents: Array<{
        id: string; fileName: string; documentType: string; evidenceType: string;
        status: string; revokedAt: string | null; verifiedAt: string | null;
        ownerScopeValid: boolean; latestDecision: string | null;
        reviewedAt: string | null; reviewerUserId: string | null;
      }>;
      legal_status: string | null;
    }>`select t.id,t.name,t.status,t.language,
        l.id as license_id,l.status as license_status,l.rights_grant_id,
        l.effective_at as license_effective_at,l.expires_at as license_expires_at,l.owner_accepted_at,
        (select q.status from bridge_qc_cases q where q.title_id=t.id order by q.reviewed_at desc nulls last,q.id desc limit 1) as qc_status,
        (select q.reviewed_at from bridge_qc_cases q where q.title_id=t.id order by q.reviewed_at desc nulls last,q.id desc limit 1) as qc_reviewed_at,
        coalesce((select json_agg(json_build_object(
          'id',g.id,'status',g.status,'territories',g.territories,'languages',g.languages,
          'windowStart',g.window_start,'windowEnd',g.window_end,'exclusivity',g.exclusivity,'evidence',g.evidence
        ) order by g.created_at desc) from bridge_rights_grants g where g.title_id=t.id),'[]'::json) as grants,
        coalesce((select json_agg(json_build_object(
          'id',d.id,'fileName',d.file_name,'documentType',d.document_type,
          'evidenceType',dl.evidence_type,'status',d.status,'revokedAt',d.revoked_at,
          'verifiedAt',d.verified_at,
          'ownerScopeValid',(d.owner_user_id=t.owner_user_id or (t.owner_account_type='studio' and d.owner_organization_id=t.owner_organization_id)),
          'latestDecision',latest.decision,
          'reviewedAt',latest.reviewed_at,'reviewerUserId',latest.reviewer_user_id
        ) order by dl.created_at desc)
          from bridge_title_document_links dl
          join bridge_creator_documents d on d.id=dl.document_id
          left join lateral (
            select r.decision,r.reviewed_at,r.reviewer_user_id
            from bridge_legal_evidence_reviews r
            where r.title_id=t.id and r.source_kind='creator_document' and r.document_id=d.id
            order by r.reviewed_at desc,r.id desc limit 1
          ) latest on true
          where dl.title_id=t.id),'[]'::json) as documents,
        (select lc.status from bridge_legal_cases lc where lc.title_id=t.id
          order by lc.created_at desc limit 1) as legal_status
      from bridge_titles t
      left join lateral (
        select l0.id,l0.status,l0.rights_grant_id,l0.effective_at,l0.expires_at,l0.owner_accepted_at
        from bridge_title_licenses l0 where l0.title_id=t.id
        order by l0.created_at desc limit 1
      ) l on true
      where ${actor.internalRole === "super_admin"} or exists (
        select 1 from bridge_title_legal_reviewer_assignments a
        where a.title_id=t.id and a.reviewer_user_id=${actor.userId}::text
          and a.reviewer_role='LEGAL' and a.status='ACTIVE' and a.revoked_at is null
      )
      order by t.updated_at desc,t.name asc`;
    return {
      titles: rows.map((row) => ({
        ...row,
        license_effective_at: row.license_effective_at
          ? (row.license_effective_at instanceof Date ? row.license_effective_at.toISOString() : new Date(row.license_effective_at).toISOString())
          : null,
        license_expires_at: row.license_expires_at
          ? (row.license_expires_at instanceof Date ? row.license_expires_at.toISOString() : new Date(row.license_expires_at).toISOString())
          : null,
        owner_accepted_at: row.owner_accepted_at
          ? (row.owner_accepted_at instanceof Date ? row.owner_accepted_at.toISOString() : new Date(row.owner_accepted_at).toISOString())
          : null,
        qc_reviewed_at: row.qc_reviewed_at
          ? (row.qc_reviewed_at instanceof Date ? row.qc_reviewed_at.toISOString() : new Date(row.qc_reviewed_at).toISOString())
          : null,
        grants: Array.isArray(row.grants) ? row.grants : [],
        documents: Array.isArray(row.documents) ? row.documents : [],
      })),
      readOnly: true as const,
    };
  });


/** Short-lived download capability for an assigned, verified legal evidence file. */
export const requestLegalEvidenceDocumentDownload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), documentId: z.string().min(8).max(120) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin" && actor.internalRole !== "legal_reviewer")
      throw new Error("Legal Desk access required");
    const sql = await getSql();
    const [document] = await sql<{ id: string; file_name: string; storage_key: string; status: string; revoked_at: string | Date | null }>`select d.id,d.file_name,d.storage_key,d.status,d.revoked_at
      from bridge_creator_documents d
      join bridge_title_document_links dl on dl.document_id=d.id and dl.title_id=${data.titleId}
      join bridge_titles t on t.id=dl.title_id
      where d.id=${data.documentId}
        and (d.owner_user_id=t.owner_user_id or (t.owner_account_type='studio' and d.owner_organization_id=t.owner_organization_id))
      limit 1`;
    if (!document || document.status !== "VERIFIED" || document.revoked_at)
      throw new Error("Only verified, non-revoked, title-linked legal evidence can be opened");
    if (actor.internalRole === "legal_reviewer") {
      const [assignment] = await sql<{ id: string }>`select id from bridge_title_legal_reviewer_assignments
        where title_id=${data.titleId} and reviewer_user_id=${actor.userId}::text
          and reviewer_role='LEGAL' and status='ACTIVE' and revoked_at is null limit 1`;
      if (!assignment) throw new Error("This title is not assigned to your Legal Reviewer account");
    }
    const { signDownload } = await import("./oci-object-storage.server");
    const signed = await signDownload({ key: document.storage_key, expiresIn: 300 });
    await audit(sql, actor.userId, data.titleId, "legal.evidence_document_download_signed", {
      documentId: document.id,
      fileName: document.file_name,
      actedAsRole: actor.internalRole === "super_admin" ? "super_admin" : "legal_reviewer",
      expiresInSeconds: 300,
    });
    return signed;
  });


/**
 * Attach an already verified OTHER document as explicit Telugu-scope evidence
 * to a DRAFT grant. This does not approve the grant, alter its status, or
 * authorize Loop publication.
 */
export const attachTeluguRightsEvidence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    grantId: z.string().uuid(),
    documentId: z.string().min(8).max(120),
    reason: z.string().trim().min(8).max(2000),
    confirmation: z.literal(true),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin")
      throw new Error("Only verified Super Admin may attach grant-scope evidence");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [grant] = await tx<{
        id: string; title_id: string; status: string; languages: string[];
        evidence: Array<{ type?: string; language?: string; documentId?: string }>;
        owner_user_id: string; owner_account_type: string; owner_organization_id: string | null;
      }>`select g.id,g.title_id,g.status,g.languages,g.evidence,
          t.owner_user_id,t.owner_account_type,t.owner_organization_id
        from bridge_rights_grants g join bridge_titles t on t.id=g.title_id
        where g.id=${data.grantId} for update of g,t`;
      if (!grant || grant.status !== "DRAFT")
        throw new Error("Telugu-specific evidence can only be attached to a DRAFT rights grant");
      const needsTelugu = (grant.languages ?? []).some((language) =>
        ["telugu", "all", "all_languages", "*"].includes(language.trim().toLowerCase())
      );
      if (!needsTelugu)
        throw new Error("This rights grant does not include Telugu or an all-language scope");
      const [document] = await tx<{ id: string; file_name: string }>`select d.id,d.file_name
        from bridge_creator_documents d
        join bridge_title_document_links dl on dl.document_id=d.id and dl.title_id=${grant.title_id}
        where d.id=${data.documentId}
          and dl.evidence_type='OTHER' and d.document_type='OTHER'
          and d.status='VERIFIED' and d.revoked_at is null
          and (d.owner_user_id=${grant.owner_user_id}
            or (${grant.owner_account_type}='studio' and d.owner_organization_id=${grant.owner_organization_id}))
        limit 1`;
      if (!document)
        throw new Error("Select a verified, title-linked OTHER document owned by this title owner or Studio");
      const existing = Array.isArray(grant.evidence) ? [...grant.evidence] : [];
      if (existing.some((entry) => entry.type === "TELUGU_RIGHTS_CONFIRMATION" && entry.language?.toLowerCase() === "telugu"))
        throw new Error("A Telugu-specific rights confirmation is already attached; review that evidence before replacing anything");
      existing.push({
        type: "TELUGU_RIGHTS_CONFIRMATION",
        language: "Telugu",
        documentId: document.id,
        fileName: document.file_name,
        reason: data.reason,
        recordedBy: actor.userId,
        recordedAt: new Date().toISOString(),
      } as unknown as (typeof existing)[number]);
      await tx`update bridge_rights_grants set evidence=${JSON.stringify(existing)}::jsonb
        where id=${grant.id} and status='DRAFT'`;
      await audit(tx, actor.userId, grant.title_id, "legal.telugu_rights_evidence_attached", {
        grantId: grant.id,
        documentId: document.id,
        fileName: document.file_name,
        language: "Telugu",
        reason: data.reason,
        internalRole: actor.internalRole,
        actedAsRole: "super_admin",
        grantStatusRemains: "DRAFT",
        rightsGrantValidityChanged: false,
        loopPublicationAuthorized: false,
      });
      return { attached: true, grantId: grant.id, documentId: document.id, grantStatus: "DRAFT" as const };
    });
  });
