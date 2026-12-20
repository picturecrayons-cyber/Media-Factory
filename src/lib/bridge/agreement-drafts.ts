import { createServerFn } from "@tanstack/react-start";
import { createHash } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import type { Actor } from "./rbac";
import {
  AGREEMENT_VERSION,
  buildAgreementText,
  defaultTermsForTitle,
  hasPlaceholders,
  unresolvedConfirmations,
  type AgreementTerms,
} from "./agreement-template";

// Agreement draft -> owner signature flow.
// Super Admin prepares (terms form, [CONFIRM] placeholders allowed while
// drafting) -> Send to owner (blocked while placeholders remain) -> owner
// signs (typed name + confirmation, timestamp/IP audit) or requests changes
// -> signed copy stored as the executed-agreement document, DRAFT rights
// grant + OWNER_ACCEPTED licence auto-created from the signed terms.
// Legal approval (grant VALID) remains Abijith's separate explicit action.
// Notifications are in-app (bridge_notifications); there is no email sender
// in the codebase yet, so no email is claimed.

const LOOP_TEMPLATE_TITLE_IDS = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);
function assertLoopTemplateTitle(titleId: string) {
  if (!LOOP_TEMPLATE_TITLE_IDS.has(titleId))
    throw new Error("Loop agreement template is currently available only for the three slate films");
}
function assertSuperAdmin(actor: Actor) {
  if (!actor.emailVerified || actor.internalRole !== "super_admin")
    throw new Error("Only the verified Super Admin may manage agreement drafts");
}

async function audit(tx: Sql, user: string, title: string, action: string, metadata: object) {
  await tx`insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values (${user},${action},'bridge_title',${title},${JSON.stringify(metadata)})`;
}

async function notify(
  tx: Sql,
  opts: { recipient: string; titleId: string; eventKey: string; title: string; message: string },
) {
  await tx`insert into bridge_notifications(
    event_key, recipient_user_id, category, title, message, target_path, source_type, source_id
  ) values (
    ${opts.eventKey}, ${opts.recipient}, 'LICENSING', ${opts.title}, ${opts.message},
    ${`/title/${opts.titleId}?tab=licensing`}, 'bridge_title', ${opts.titleId}
  ) on conflict (event_key) do nothing`;
}

const termsInput = z.object({
  titleId: z.string().min(8),
  ownerName: z.string().trim().min(2).max(200),
  ownerEntity: z.string().trim().max(200).optional(),
  ownerEmail: z.string().trim().max(200).optional(),
  rightsOwnerSharePct: z.number().int().min(0).max(100).default(80),
  distributorSharePct: z.number().int().min(0).max(100).default(20),
  windowStart: z.string().date().nullable().optional(),
  windowEnd: z.string().date().nullable().optional(),
  rentPricePaise: z.number().int().min(0).default(9900),
  existingLicencesNote: z.string().trim().max(2000).optional(),
  chainOfTitleNote: z.string().trim().max(2000).optional(),
  confirmations: z.array(z.string().trim().min(3).max(300)).max(20).default([]),
});

export async function prepareAgreementDraft(tx: Sql, actor: Actor, input: z.infer<typeof termsInput>) {
  const data = termsInput.parse(input);
  assertSuperAdmin(actor);
  assertLoopTemplateTitle(data.titleId);
  const [title] = await tx<{
    name: string; language: string; year: number | null;
    owner_user_id: string; owner_account_type: string; owner_organization_id: string | null;
  }>`select name,language,year,owner_user_id,owner_account_type,owner_organization_id
     from bridge_titles where id=${data.titleId} for update`;
  if (!title) throw new Error("Title not found");
  const [openLicence] = await tx<{ id: string }>`select id from bridge_title_licenses
    where title_id=${data.titleId} and status in ('APPROVED','AUTHORIZED','SUSPENDED') limit 1`;
  if (openLicence) throw new Error("This title already has an approved licence; a new agreement cannot be prepared");
  const defaults = defaultTermsForTitle(title.name, title.language);
  const terms: AgreementTerms = {
    ...defaults,
    filmYear: title.year ? String(title.year) : defaults.filmYear,
    ownerName: data.ownerName,
    ownerEntity: data.ownerEntity ?? defaults.ownerEntity,
    ownerEmail: data.ownerEmail ?? defaults.ownerEmail,
    rightsOwnerSharePct: data.rightsOwnerSharePct,
    distributorSharePct: data.distributorSharePct,
    windowStart: data.windowStart ?? null,
    windowEnd: data.windowEnd ?? null,
    rentPricePaise: data.rentPricePaise,
    existingLicencesNote: data.existingLicencesNote ?? defaults.existingLicencesNote,
    chainOfTitleNote: data.chainOfTitleNote ?? defaults.chainOfTitleNote,
    confirmations: data.confirmations,
  };
  const text = buildAgreementText(terms);
  const sha = createHash("sha256").update(text).digest("hex");
  await tx`update bridge_agreement_drafts set status='SUPERSEDED',updated_at=now()
    where title_id=${data.titleId} and status in ('DRAFT','CHANGES_REQUESTED','SENT')`;
  const [draft] = await tx<{ id: string }>`insert into bridge_agreement_drafts(
    title_id,owner_user_id,status,agreement_version,terms,agreement_text,agreement_text_sha256,created_by
  ) values (${data.titleId},${title.owner_user_id},'DRAFT',${AGREEMENT_VERSION},
    ${JSON.stringify(terms)}::jsonb,${text},${sha},${actor.userId}) returning id`;
  await audit(tx, actor.userId, data.titleId, "agreement.draft_prepared", {
    draftId: draft.id, unresolved: unresolvedConfirmations(terms),
  });
  return { draftId: draft.id, status: "DRAFT" as const, unresolved: unresolvedConfirmations(terms) };
}

export const prepareBridgeAgreementDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(termsInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => prepareAgreementDraft(tx, actor, data));
  });

const draftIdInput = z.object({ draftId: z.string().uuid() });

export async function sendAgreementDraft(tx: Sql, actor: Actor, input: z.infer<typeof draftIdInput>) {
  const data = draftIdInput.parse(input);
  assertSuperAdmin(actor);
  const [draft] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string;
    agreement_text: string; terms: AgreementTerms;
  }>`select id,title_id,owner_user_id,status,agreement_text,terms
     from bridge_agreement_drafts where id=${data.draftId} for update`;
  if (!draft) throw new Error("Agreement draft not found");
  assertLoopTemplateTitle(draft.title_id);
  if (draft.status !== "DRAFT" && draft.status !== "CHANGES_REQUESTED")
    throw new Error("Only an unsent draft can be sent to the owner");
  const unresolved = unresolvedConfirmations(draft.terms);
  if (unresolved.length || hasPlaceholders(draft.agreement_text))
    throw new Error(`Resolve [CONFIRM] items before sending: ${unresolved.join("; ") || "placeholders remain in text"}`);
  if (!draft.terms.windowStart || !draft.terms.windowEnd || draft.terms.windowEnd <= draft.terms.windowStart)
    throw new Error("Agreement window end must be after start before sending");
  if (draft.terms.rightsOwnerSharePct !== 80 || draft.terms.distributorSharePct !== 20)
    throw new Error("The approved Loop template split is 80:20; confirm the split before sending");
  await tx`update bridge_agreement_drafts set status='SENT',sent_at=now(),updated_at=now() where id=${draft.id}`;
  await notify(tx, {
    recipient: draft.owner_user_id, titleId: draft.title_id,
    eventKey: `agreement:${draft.id}:sent`,
    title: "Loop licence agreement ready to sign",
    message: "Bridge has sent the Crayons Loop TVOD licence agreement for your film. Read it in your dashboard, then Accept & sign or Request changes.",
  });
  await audit(tx, actor.userId, draft.title_id, "agreement.draft_sent", { draftId: draft.id });
  return { status: "SENT" as const };
}

export const sendBridgeAgreementDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(draftIdInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => sendAgreementDraft(tx, actor, data));
  });

const signInput = z.object({
  draftId: z.string().uuid(),
  typedName: z.string().trim().min(2).max(200),
  // Owner confirms authority + agreement to the exact text shown.
  signConfirmation: z.literal(true),
});

export async function signAgreementDraft(
  tx: Sql, actor: Actor, input: z.infer<typeof signInput>, signedIp: string | null,
) {
  const data = signInput.parse(input);
  if (!actor.emailVerified || (actor.internalRole && actor.internalRole !== "super_admin"))
    throw new Error("Only the verified title owner may sign this agreement");
  const [draft] = await tx<{
    id: string; title_id: string; owner_user_id: string; status: string;
    agreement_text: string; agreement_text_sha256: string; terms: AgreementTerms; created_by: string;
  }>`select id,title_id,owner_user_id,status,agreement_text,agreement_text_sha256,terms,created_by
     from bridge_agreement_drafts where id=${data.draftId} for update`;
  if (!draft || draft.owner_user_id !== actor.userId)
    throw new Error("Agreement not found for this owner");
  if (draft.status !== "SENT") throw new Error("Agreement is not awaiting signature");
  if (hasPlaceholders(draft.agreement_text) || unresolvedConfirmations(draft.terms).length)
    throw new Error("Agreement still has unresolved [CONFIRM] items and cannot be signed");
  const terms = draft.terms;
  if (!terms.windowStart || !terms.windowEnd || terms.windowEnd <= terms.windowStart)
    throw new Error("Agreement window is invalid");

  const [title] = await tx<{
    owner_user_id: string; owner_account_type: string; owner_organization_id: string | null; language: string;
  }>`select owner_user_id,owner_account_type,owner_organization_id,language from bridge_titles where id=${draft.title_id} for update`;
  if (!title) throw new Error("Title not found");
  if (title.owner_user_id !== actor.userId) throw new Error("Title ownership changed; this agreement can no longer be signed by the former owner");

  // Signed copy stored as the executed-agreement document (verified record of
  // the in-app signature; legal evidence review is still a separate step).
  const documentId = `agreement-${draft.id}`;
  const signedText = `${draft.agreement_text}\n\n---\nSigned electronically in Crayons Bridge by ${data.typedName} at ${new Date().toISOString()} (agreement text sha256 ${draft.agreement_text_sha256}).\n`;
  await tx`insert into bridge_creator_documents(
    id,owner_user_id,owner_account_type,owner_organization_id,document_type,file_name,
    content_type,byte_size,storage_key,status,created_by,verified_at
  ) values (${documentId},${actor.userId},${title.owner_account_type},${title.owner_organization_id},
    'DISTRIBUTION_AGREEMENT',${`loop-tvod-agreement-${draft.id}.md`},'text/markdown',
    ${Buffer.byteLength(signedText)},${`bridge_agreement_drafts:${draft.id}`},'VERIFIED',${actor.userId},now())
  on conflict (id) do nothing`;
  await tx`insert into bridge_title_document_links(id,title_id,document_id,evidence_type,linked_by)
    values (${`link-${draft.id}`},${draft.title_id},${documentId},'DISTRIBUTION_AGREEMENT',${actor.userId})
    on conflict (title_id,document_id,evidence_type) do nothing`;

  // One grant per licence (Abijith 2026-12-20 duplicate-grant clutter):
  // a proposal already created a DRAFT grant + pending licence, so signing
  // REUSES that grant with the signed terms instead of inserting a second
  // orphan DRAFT. Grant stays DRAFT until legal approval makes it VALID.
  const windowStart = `${terms.windowStart}T00:00:00.000Z`;
  const windowEnd = `${terms.windowEnd}T23:59:59.000Z`;
  const [pendingLicense] = await tx<{ id: string; rights_grant_id: string }>`select id,rights_grant_id from bridge_title_licenses
    where title_id=${draft.title_id} and status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED') for update`;
  const signedEvidence = JSON.stringify([
        {
          type: "EXECUTED_DISTRIBUTION_AGREEMENT", documentId,
          agreementReference: documentId, source: "bridge_agreement_drafts",
          signedName: data.typedName, agreementTextSha256: draft.agreement_text_sha256,
          ownershipReference: documentId,
          note: "Owner chain-of-title warranty inside the signed agreement; documentary chain-of-title evidence remains subject to legal review.",
          commercialTerms: {
            rightsOwnerSharePct: 80, distributorSharePct: 20,
            exploitationModel: "TVOD", agreementVersion: AGREEMENT_VERSION,
            rentPricePaise: terms.rentPricePaise, rentWindowHours: terms.rentWindowHours,
          },
        },
      ]);
  const [grant] = pendingLicense
    ? await tx<{ id: string }>`update bridge_rights_grants set
        territories='["WORLDWIDE"]'::jsonb,languages=${JSON.stringify([terms.filmLanguage])}::jsonb,
        media='["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,window_start=${windowStart},window_end=${windowEnd},
        exclusivity='NON_EXCLUSIVE',evidence=${signedEvidence}::jsonb,status='DRAFT'
        where id=${pendingLicense.rights_grant_id} and title_id=${draft.title_id} returning id`
    : await tx<{ id: string }>`insert into bridge_rights_grants
    (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
    values (${draft.title_id},'DISTRIBUTION','["WORLDWIDE"]'::jsonb,${JSON.stringify([terms.filmLanguage])}::jsonb,
      '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,${windowStart},${windowEnd},'NON_EXCLUSIVE',
      ${JSON.stringify([
        {
          type: "EXECUTED_DISTRIBUTION_AGREEMENT", documentId,
          agreementReference: documentId, source: "bridge_agreement_drafts",
          signedName: data.typedName, agreementTextSha256: draft.agreement_text_sha256,
          ownershipReference: documentId,
          note: "Owner chain-of-title warranty inside the signed agreement; documentary chain-of-title evidence remains subject to legal review.",
          commercialTerms: {
            rightsOwnerSharePct: 80, distributorSharePct: 20,
            exploitationModel: "TVOD", agreementVersion: AGREEMENT_VERSION,
            rentPricePaise: terms.rentPricePaise, rentWindowHours: terms.rentWindowHours,
          },
        },
      ])}::jsonb,'DRAFT',${draft.created_by}) returning id`;
  const termYears =
    (new Date(windowEnd).getTime() - new Date(windowStart).getTime()) /
    (365.2425 * 24 * 60 * 60 * 1000);
  const [license] = pendingLicense
    ? await tx<{ id: string }>`update bridge_title_licenses set rights_grant_id=${grant.id},
        owner_user_id=${actor.userId},status='OWNER_ACCEPTED',term_years=${termYears},
        effective_at=${windowStart},expires_at=${windowEnd},agreement_version=${AGREEMENT_VERSION},
        agreement_document_id=${documentId},owner_accepted_at=now(),owner_accepted_by=${actor.userId},
        requested_rights_model='DIGITAL_NON_EXCLUSIVE',requested_term_type='FIXED_TERM',
        requested_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
        rights_owner_share_percent=80,distributor_share_percent=20,
        approved_rights_model='DIGITAL_NON_EXCLUSIVE',approved_term_type='FIXED_TERM',
        approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED',
        updated_at=now() where id=${pendingLicense.id} returning id`
    : await tx<{ id: string }>`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,revenue_share_percent,term_years,
    effective_at,expires_at,agreement_version,agreement_document_id,owner_accepted_at,owner_accepted_by,created_by,
    requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
    rights_owner_share_percent,distributor_share_percent,
    approved_rights_model,approved_term_type,approved_third_party_distribution_policy
  ) values (${draft.title_id},${grant.id},${actor.userId},'OWNER_ACCEPTED',
    'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',80,${termYears},${windowStart},${windowEnd},
    ${AGREEMENT_VERSION},${documentId},now(),${actor.userId},${draft.created_by},
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',80,20,
    'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED') returning id`;

  await tx`update bridge_agreement_drafts set status='SIGNED',agreement_text=${signedText},signed_name=${data.typedName},
    signed_at=now(),signed_ip=${signedIp},document_id=${documentId},
    rights_grant_id=${grant.id},license_id=${license.id},updated_at=now() where id=${draft.id}`;
  await notify(tx, {
    recipient: draft.created_by, titleId: draft.title_id,
    eventKey: `agreement:${draft.id}:signed`,
    title: "Owner signed the Loop agreement",
    message: `${data.typedName} signed the Loop TVOD agreement. Draft rights grant created; legal evidence review + legal approval are the next Super Admin steps.`,
  });
  await notify(tx, {
    recipient: actor.userId, titleId: draft.title_id,
    eventKey: `agreement:${draft.id}:signed-owner`,
    title: "Agreement signed",
    message: "Your signed Loop TVOD agreement is recorded. Bridge legal review is the next step; the film is not published yet.",
  });
  await audit(tx, actor.userId, draft.title_id, "agreement.signed", {
    draftId: draft.id, documentId, grantId: grant.id, licenseId: license.id,
    signedName: data.typedName, signedIp, agreementTextSha256: draft.agreement_text_sha256,
  });
  return { status: "SIGNED" as const, documentId, grantId: grant.id, licenseId: license.id };
}

export const signBridgeAgreementDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(signInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    let signedIp: string | null = null;
    try {
      const { getRequestIP } = await import("@tanstack/react-start/server");
      signedIp = getRequestIP({ xForwardedFor: true }) ?? null;
    } catch {
      signedIp = null;
    }
    return (await getSql()).transaction((tx) => signAgreementDraft(tx, actor, data, signedIp));
  });

const changesInput = z.object({
  draftId: z.string().uuid(),
  note: z.string().trim().min(8).max(2000),
});

export async function requestAgreementChanges(tx: Sql, actor: Actor, input: z.infer<typeof changesInput>) {
  const data = changesInput.parse(input);
  if (!actor.emailVerified || (actor.internalRole && actor.internalRole !== "super_admin"))
    throw new Error("Only the verified title owner may request changes");
  const [draft] = await tx<{ id: string; title_id: string; owner_user_id: string; status: string; created_by: string }>`
    select id,title_id,owner_user_id,status,created_by from bridge_agreement_drafts
    where id=${data.draftId} for update`;
  if (!draft || draft.owner_user_id !== actor.userId)
    throw new Error("Agreement not found for this owner");
  if (draft.status !== "SENT") throw new Error("Agreement is not awaiting your response");
  const [currentTitle] = await tx<{ owner_user_id: string }>`select owner_user_id from bridge_titles where id=${draft.title_id} for update`;
  if (!currentTitle || currentTitle.owner_user_id !== actor.userId) throw new Error("Title ownership changed; former owner cannot respond");
  await tx`update bridge_agreement_drafts set status='CHANGES_REQUESTED',change_note=${data.note},updated_at=now()
    where id=${draft.id}`;
  await notify(tx, {
    recipient: draft.created_by, titleId: draft.title_id,
    eventKey: `agreement:${draft.id}:changes:${Date.now()}`,
    title: "Owner requested agreement changes",
    message: data.note,
  });
  await audit(tx, actor.userId, draft.title_id, "agreement.changes_requested", {
    draftId: draft.id, note: data.note,
  });
  return { status: "CHANGES_REQUESTED" as const };
}

export const requestBridgeAgreementChanges = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(changesInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => requestAgreementChanges(tx, actor, data));
  });

export const listBridgeAgreementDrafts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const [title] = await sql<{ owner_user_id: string }>`
      select owner_user_id from bridge_titles where id=${data.titleId}`;
    if (!title) throw new Error("Not found");
    const isSuperAdmin = actor.emailVerified && actor.internalRole === "super_admin";
    const isOwner = title.owner_user_id === actor.userId && (!actor.internalRole || actor.internalRole === "super_admin");
    if (!isSuperAdmin && !isOwner) throw new Error("Forbidden");
    type DraftRow = {
      id: string; status: string; terms: AgreementTerms; agreement_text: string;
      change_note: string | null; signed_name: string | null;
      signed_at: string | Date | null; sent_at: string | Date | null;
      created_at: string | Date;
    };
    const rows = isOwner && !isSuperAdmin
      ? await sql<DraftRow>`select id,status,terms,agreement_text,change_note,signed_name,signed_at,sent_at,created_at
         from bridge_agreement_drafts where title_id=${data.titleId}
         and status in ('SENT','CHANGES_REQUESTED','SIGNED')
         order by created_at desc limit 10`
      : await sql<DraftRow>`select id,status,terms,agreement_text,change_note,signed_name,signed_at,sent_at,created_at
         from bridge_agreement_drafts where title_id=${data.titleId}
         order by created_at desc limit 10`;
    return {
      drafts: rows.map((r) => ({
        ...r,
        unresolved: unresolvedConfirmations(r.terms),
        signed_at: r.signed_at ? new Date(r.signed_at).toISOString() : null,
        sent_at: r.sent_at ? new Date(r.sent_at).toISOString() : null,
        created_at: new Date(r.created_at).toISOString(),
      })),
    };
  });
