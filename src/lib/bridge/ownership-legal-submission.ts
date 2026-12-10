import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { canEditOwnershipLegalClaim, canInitiateExistingTitleClaim, canDecideOwnershipLegalPackage, canDecideOwnershipLegalIntake, canReadOwnershipLegalEvidence } from "./ownership-legal-submission-policy";
import { ownershipPackageDigest } from "./ownership-legal-package-integrity";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };
const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(), z.number(), z.boolean(), z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ])
);

const DECLARATION_VERSION = "CRAYONS-BRIDGE-OWNER-DECLARATION-1.1";
const CONSENT_VERSION = "OWNER-LEGAL-CONSENT-1";
const CONSENT_TEXT = "I confirm that the information and evidence in this ownership package is accurate to the best of my knowledge, that I am acting in the declared legal capacity, and that I authorize Crayons Bridge to process this package for Super Admin intake and independent Legal review. I understand this declaration is not, by itself, proof of copyright ownership or an executed rights grant.";
const payloadSchema = z.object({
  legalName: z.string().trim().min(3).max(180),
  contactEmail: z.string().trim().email().max(254),
  contactPhone: z.string().trim().min(6).max(40),
  banner: z.string().trim().min(2).max(180),
  capacity: z.enum(["PRODUCER_AND_OWNER","AUTHORIZED_RIGHTSHOLDER","PRODUCER_ONLY","ASSIGNEE","OTHER"]),
  capacityDetails: z.string().trim().max(2000).default(""),
  agreementDate: z.string().trim().min(1).max(30),
  signatoryCapacity: z.string().trim().min(3).max(200),
  agreementTerms: z.string().trim().min(10).max(5000),
  ownershipHistory: z.array(z.object({
    holder: z.string().trim().min(2).max(180),
    event: z.enum(["ORIGINAL_CREATION","PRODUCTION","ASSIGNMENT","LICENSE","INHERITANCE","OTHER"]),
    effectiveDate: z.string().max(30),
    reference: z.string().trim().max(500).default(""),
  })).min(1).max(30),
  territories: z.array(z.string().trim().min(2).max(80)).min(1).max(100),
  rightsTypes: z.array(z.enum(["THEATRICAL","TV_SATELLITE","TVOD","SVOD","AVOD","FVOD","AIRLINE","ANCILLARY","OVERSEAS","OTHER"])).min(1).max(30),
  platforms: z.array(z.enum(["TVOD","SVOD","AVOD","FVOD","SATELLITE","THEATRICAL","AIRLINE","OTHER"])).min(1),
  languages: z.array(z.string().trim().min(2).max(80)).min(1).max(30),
  rightsStart: z.string().min(10).max(40),
  rightsEnd: z.string().trim().min(1).max(40),
  exclusivity: z.enum(["EXCLUSIVE","NON_EXCLUSIVE","NOT_GRANTED"]),
  restrictions: z.string().trim().max(4000).default(""),
  metadata: z.object({
    title: z.string().trim().min(2).max(240),
    year: z.number().int().min(1888).max(2100),
    language: z.string().trim().min(2).max(80),
    runtimeMinutes: z.number().int().min(1).max(1000),
    synopsis: z.string().trim().min(20).max(8000),
    director: z.string().trim().min(2).max(180),
    producer: z.string().trim().min(2).max(180),
    cast: z.array(z.string().trim().min(2).max(180)).max(100),
  }),
  metadataConfirmed: z.boolean(),
  assetsConfirmed: z.boolean(),
  evidenceDocumentIds: z.array(z.string().min(16).max(64)).min(1).max(100),
}).superRefine((payload, ctx) => {
  const start = new Date(payload.rightsStart);
  if (!Number.isFinite(start.getTime())) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["rightsStart"], message: "Rights start date is invalid" });
  }
  if (payload.rightsEnd) {
    const end = new Date(payload.rightsEnd);
    if (!Number.isFinite(end.getTime()) || end <= start) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["rightsEnd"], message: "Rights end date must be valid and later than the start date" });
    }
  }
});
const saveSchema = z.object({ titleId: z.string().min(8), payload: z.record(z.string(), jsonValueSchema) });
const submitSchema = z.object({
  titleId: z.string().min(8),
  signedName: z.string().trim().min(3).max(180),
  confirmTruth: z.literal(true),
  confirmAuthority: z.literal(true),
  confirmElectronicSignature: z.literal(true),
});

const loadBridgeMail = createServerOnlyFn(() => import("./mail.server"));

function escapeEmailHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

async function enqueueOwnerNotification(
  db: Awaited<ReturnType<typeof getSql>>,
  input: { userId: string; eventKey: string; title: string; status: string; detail: string },
): Promise<string | null> {
  const recipients = await db<{ email: string }>`
    select email from bridge_profiles
    where user_id = ${input.userId} and email_verified = true and email is not null
    limit 1
  `;
  if (!recipients[0]?.email) return null;
  await db`
    insert into bridge_notification_outbox(event_key,recipient_email,subject,text_body)
    values(
      ${input.eventKey},${recipients[0].email},
      ${`Crayons Bridge ownership update: ${input.title}`},
      ${`Your ownership submission for "${input.title}" is now: ${input.status}. ${input.detail} Sign in to Crayons Bridge to view the confidential review status.`}
    )
    on conflict (event_key) do nothing
  `;
  return input.eventKey;
}

async function dispatchOwnerNotification(eventKey: string | null): Promise<void> {
  if (!eventKey) return;
  const sql = await getSql();
  const claimed = await sql<{ id: string; recipient_email: string; subject: string; text_body: string }>`
    update bridge_notification_outbox
    set status='sending',attempts=attempts+1,processing_started_at=now(),updated_at=now()
    where event_key=${eventKey} and next_attempt_at<=now()
      and (status in ('pending','failed') or (status='sending' and processing_started_at < now()-interval '10 minutes'))
    returning id,recipient_email,subject,text_body
  `;
  const message = claimed[0];
  if (!message) return;
  try {
    const { formatBrandedEmailHtml, sendTransactionalEmail } = await loadBridgeMail();
    const title = message.subject.replace("Crayons Bridge ownership update: ", "");
    const detail = message.text_body.replace(/^Your ownership submission for "[\s\S]*?" is now: /, "");
    const html = formatBrandedEmailHtml(
      message.subject,
      `<p>Your ownership submission for <strong>${escapeEmailHtml(title)}</strong> has a workflow update.</p><p>${escapeEmailHtml(detail)}</p>`,
      { label: "Open Crayons Bridge", url: "https://bridge.crayonspictures.in/dashboard" },
    );
    const sent = await sendTransactionalEmail({
      to: message.recipient_email, subject: message.subject, text: message.text_body,
      html, category: "bridge_owner_legal_review",
    });
    await sql`
      update bridge_notification_outbox set status='sent',sent_at=now(),
        provider_message_id=${sent.messageId ?? null},last_error=null,processing_started_at=null,updated_at=now()
      where id=${message.id}::uuid
    `;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "mail_delivery_failed";
    await sql`
      update bridge_notification_outbox set status='failed',last_error=${reason.slice(0,500)},
        next_attempt_at=now()+make_interval(mins=>least(60,greatest(1,power(2,least(attempts,6))::int))),
        processing_started_at=null,updated_at=now()
      where id=${message.id}::uuid
    `;
    console.warn("Bridge owner notification queued for retry", { eventKey, error: reason });
  }
}

async function requireClaim(sql: Awaited<ReturnType<typeof getSql>>, titleId: string, userId: string) {
  const rows = await sql<{
    title_id: string; title_name: string; title_status: string; claimant_user_id: string;
    submission_status: string; legal_status: string | null; intake_status: string | null;
  }>`
    select s.title_id,t.name as title_name,t.status as title_status,s.submission_status,
      s.owner_user_id as claimant_user_id,ev.to_status as legal_status,iev.to_status as intake_status
    from bridge_title_owner_submissions s
    join bridge_titles t on t.id=s.title_id
    left join lateral (
      select e.to_status from bridge_owner_legal_packages p
      join bridge_owner_legal_package_events e on e.package_id=p.id
      where p.title_id=s.title_id and p.claimant_user_id=s.owner_user_id
      order by p.package_version desc,e.created_at desc,e.id desc limit 1
    ) ev on true
    left join lateral (
      select e.to_status from bridge_owner_legal_packages p
      join bridge_owner_legal_intake_events e on e.package_id=p.id
      where p.title_id=s.title_id and p.claimant_user_id=s.owner_user_id
      order by p.package_version desc,e.created_at desc,e.id desc limit 1
    ) iev on true
    where s.title_id=${titleId} and s.owner_user_id=${userId}
      and s.submission_status in ('DRAFT','NEEDS_CORRECTION')
      and s.details->>'mapping_type'='creator_workspace_ownership_claim'
    order by s.package_version desc nulls last limit 1
  `;
  const claim = rows[0];
  if (!claim) throw new Error("No ownership-claim invitation exists for this Creator account and title");
  if (!canEditOwnershipLegalClaim({
    submissionStatus: claim.submission_status,
    legalStatus: claim.legal_status,
    intakeStatus: claim.intake_status,
  })) {
    throw new Error("This ownership package is submitted or decided. Only a requested-corrections package can be edited.");
  }
  return claim;
}

function agreementText(payload: z.infer<typeof payloadSchema>, titleName: string, signedName: string, signedAt: string) {
  return [
    "CRAYONS BRIDGE — PRODUCER / OWNERSHIP DECLARATION",
    "Document type: Creator-generated declaration and producer agreement record",
    "Declaration version: " + DECLARATION_VERSION,
    "Title: " + titleName + " (" + payload.metadata.year + ")",
    "Claimant: " + payload.legalName,
    "Banner: " + payload.banner,
    "Declared capacity: " + payload.capacity + (payload.capacityDetails ? " — " + payload.capacityDetails : ""),
    "Agreement date: " + payload.agreementDate,
    "Signatory capacity: " + payload.signatoryCapacity,
    "Agreement terms: " + payload.agreementTerms,
    "Contact: " + payload.contactEmail + " | " + payload.contactPhone,
    "Film metadata: " + JSON.stringify(payload.metadata),
    "Verified evidence document IDs: " + payload.evidenceDocumentIds.join(", "),
    "Ownership history: " + JSON.stringify(payload.ownershipHistory),
    "Metadata confirmation: " + payload.metadataConfirmed + " | Asset confirmation: " + payload.assetsConfirmed,
    "Rights requested/declarations: " + JSON.stringify({
      territories: payload.territories, rightsTypes: payload.rightsTypes,
      platforms: payload.platforms, languages: payload.languages,
      start: payload.rightsStart, end: payload.rightsEnd,
      exclusivity: payload.exclusivity, restrictions: payload.restrictions,
    }),
    "Commercial/legal effect: This is a claimant declaration submitted for independent verification. It does not itself transfer copyright, grant a license, or change Bridge's canonical owner.",
    "Electronic signature attestation: " + signedName + " | " + signedAt,
  ].join("\n");
}

/**
 * Lets a verified Creator initiate a claim against an existing canonical title.
 * This creates only a private claimant-intake record; it never changes title ownership.
 */
export const listClaimableExistingTitles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Verified Creator or Studio account required");
    }
    const sql = await getSql();
    if (actor.accountType === "studio") {
      if (!actor.organizationId) throw new Error("Active Studio organization required");
      const membership = await sql<{ active: boolean }>`
        select exists (
          select 1 from bridge_organization_memberships
          where organization_id = ${actor.organizationId}
            and user_id = ${actor.userId}
            and status = 'active'
        ) as active
      `;
      if (!membership[0]?.active) throw new Error("Active Studio organization membership required");
    }
    const rows = await sql<{
      id: string; name: string; year: number | null; language: string | null; status: string;
    }>`
      select t.id,t.name,t.year,t.language,t.status
      from bridge_titles t
      where t.status <> 'ARCHIVED'
        and t.owner_user_id is distinct from ${actor.userId}
        and not (
          ${actor.accountType === "studio" && Boolean(actor.organizationId)}
          and t.owner_organization_id = ${actor.organizationId ?? null}
        )
        and not exists (
          select 1 from bridge_title_owner_submissions s
          where s.title_id=t.id
            and s.owner_user_id=${actor.userId}
            and s.details->>'mapping_type'='creator_workspace_ownership_claim'
        )
      order by t.name asc,t.id asc
      limit 500
    `;
    return { titles: rows };
  });

export const startMyOwnershipLegalClaim = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8).max(128) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Verified Creator or Studio account required");
    }
    const sql = await getSql();
    return await sql.transaction(async (tx) => {
      const titles = await tx<{
        id: string; name: string; status: string; year: number | null; language: string | null;
        runtime_minutes: number | null; synopsis: string | null; owner_user_id: string;
        owner_organization_id: string | null;
      }>`
        select id,name,status,year,language,runtime_minutes,synopsis,owner_user_id,owner_organization_id
        from bridge_titles where id=${data.titleId} for update
      `;
      const title = titles[0];
      if (!title || title.status === "ARCHIVED") throw new Error("Existing claimable title not found");
      if (actor.accountType === "studio" && actor.organizationId && title.owner_organization_id === actor.organizationId) {
        throw new Error("You cannot initiate a claim against a title already owned by your Studio organization");
      }
      if (!canInitiateExistingTitleClaim({
        actorRole: actor.internalRole,
        accountType: actor.accountType,
        actorUserId: actor.userId,
        canonicalOwnerUserId: title.owner_user_id,
      })) throw new Error("You cannot initiate a claim against a title already owned by this account");
      if (actor.accountType === "studio") {
        if (!actor.organizationId) throw new Error("Active Studio organization required");
        const membership = await tx<{ active: boolean }>`
          select exists (
            select 1 from bridge_organization_memberships
            where organization_id=${actor.organizationId}
              and user_id=${actor.userId}
              and status='active'
          ) as active
        `;
        if (!membership[0]?.active) throw new Error("Active Studio organization membership required");
      }
      const existing = await tx<{ id: string }>`
        select id from bridge_title_owner_submissions
        where title_id=${title.id} and owner_user_id=${actor.userId}
          and details->>'mapping_type'='creator_workspace_ownership_claim'
        limit 1
      `;
      if (existing[0]) return { created: false as const, titleId: title.id, titleName: title.name };
      const versions = await tx<{ version: number }>`
        select coalesce(max(package_version),0)::int as version
        from bridge_title_owner_submissions where title_id=${title.id}
      `;
      const version = Number(versions[0]?.version ?? 0) + 1;
      const claimId = randomUUID().replaceAll("-", "");
      const details = {
        mapping_type: "creator_workspace_ownership_claim",
        claim_origin: "claimant_initiated",
        canonical_title_id: title.id,
      };
      const snapshot = {
        schemaVersion: 1,
        submissionKind: "existing_title_ownership_claim",
        title: {
          id: title.id, name: title.name, statusAtClaim: title.status,
          year: title.year, language: title.language,
          runtimeMinutes: title.runtime_minutes, synopsis: title.synopsis,
          canonicalOwnerUserId: title.owner_user_id,
          canonicalOwnerOrganizationId: title.owner_organization_id,
        },
        claimant: { userId: actor.userId, accountType: actor.accountType, organizationId: actor.organizationId ?? null },
        claimOrigin: "claimant_initiated",
      };
      await tx`
        insert into bridge_title_owner_submissions
          (id,title_id,owner_user_id,owner_organization_id,details,package_version,
           package_snapshot,submission_status,submitted_at,submitted_by,updated_by,updated_at)
        values (
          ${claimId},${title.id},${actor.userId},
          ${actor.accountType === "studio" ? actor.organizationId : null},
          ${JSON.stringify(details)}::jsonb,${version},${JSON.stringify(snapshot)}::jsonb,
          'DRAFT',null,null,${actor.userId},now()
        )
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "owner_legal_submission.claim_initiated",
        entityType: "bridge_title",
        entityId: title.id,
        metadata: { claimId, packageVersion: version, claimOrigin: "claimant_initiated" },
      }, tx);
      return { created: true as const, titleId: title.id, titleName: title.name };
    });
  });

export const listMyOwnershipLegalClaims = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) throw new Error("Creator account required");
    const sql = await getSql();
    const rows = await sql<{
      title_id: string; title_name: string; title_status: string; submission_status: string;
      package_status: string | null; intake_status: string | null; package_version: number | null;
      year: number | null; language: string | null; runtime_minutes: number | null; synopsis: string | null;
      draft_payload: JsonObject | null;
    }>`
      select distinct on (s.title_id) s.title_id,t.name as title_name,t.status as title_status,s.submission_status,
        coalesce(ev.to_status,p.status) as package_status,iev.to_status as intake_status,
        p.package_version,t.year,t.language,t.runtime_minutes,t.synopsis,d.payload as draft_payload
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id=s.title_id
      left join bridge_owner_legal_drafts d on d.title_id=s.title_id and d.claimant_user_id=s.owner_user_id
      left join lateral (
        select id,status,package_version from bridge_owner_legal_packages
        where title_id=s.title_id and claimant_user_id=s.owner_user_id
        order by package_version desc limit 1
      ) p on true
      left join lateral (
        select to_status from bridge_owner_legal_package_events
        where package_id=p.id order by created_at desc,id desc limit 1
      ) ev on true
      left join lateral (
        select to_status from bridge_owner_legal_intake_events
        where package_id=p.id order by created_at desc,id desc limit 1
      ) iev on true
      where s.owner_user_id=${actor.userId}
        and s.details->>'mapping_type'='creator_workspace_ownership_claim'
        and s.submission_status in ('DRAFT','NEEDS_CORRECTION')
      order by s.title_id,s.package_version desc
    `;
    return { claims: rows };
  });

export const saveMyOwnershipLegalDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(saveSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) throw new Error("Creator account required");
    const sql = await getSql();
    await requireClaim(sql, data.titleId, actor.userId);
    const docs = z.array(z.string().min(16).max(64)).max(100).parse(data.payload.evidenceDocumentIds ?? []);
    if (docs.length) {
      const owned = await sql<{ id: string }>`
        select id from bridge_creator_documents
        where id = any(${docs}::text[]) and owner_user_id=${actor.userId} and status='VERIFIED'
      `;
      if (owned.length !== new Set(docs).size) throw new Error("Every linked evidence file must be verified and owned by this Creator account");
    }
    await sql`
      insert into bridge_owner_legal_drafts(title_id,claimant_user_id,payload,updated_at)
      values(${data.titleId},${actor.userId},${JSON.stringify(data.payload)}::jsonb,now())
      on conflict(title_id,claimant_user_id) do update
      set payload=excluded.payload,updated_at=now()
    `;
    await writeAudit({actorUserId:actor.userId,action:"owner_legal_submission.draft_saved",entityType:"bridge_title",entityId:data.titleId});
    return { saved: true as const };
  });

export const submitMyOwnershipLegalPackage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(submitSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) throw new Error("Creator account required");
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const claim = await requireClaim(tx, data.titleId, actor.userId);
      const drafts = await tx<{ payload: JsonObject }>`
        select payload from bridge_owner_legal_drafts
        where title_id=${data.titleId} and claimant_user_id=${actor.userId} for update
      `;
      if (!drafts[0]) throw new Error("Save the complete legal and metadata draft before signing");
      const payload = payloadSchema.parse(drafts[0].payload);
      if (!payload.metadataConfirmed || !payload.assetsConfirmed) {
        throw new Error("Confirm the title metadata and asset information before final submission");
      }
      if (data.signedName.toLocaleLowerCase() !== payload.legalName.toLocaleLowerCase()) throw new Error("The electronic signature name must match the declared legal name");
      const docs = payload.evidenceDocumentIds;
      if (docs.length) {
        const owned = await tx<{ id: string; document_type: string }>`
          select id,document_type from bridge_creator_documents
          where id = any(${docs}::text[]) and owner_user_id=${actor.userId} and status='VERIFIED'
        `;
        if (owned.length !== new Set(docs).size) throw new Error("Evidence ownership or verification changed; review the selected documents");
        for (const doc of owned) {
          await tx`
            insert into bridge_title_document_links(id,title_id,document_id,evidence_type,linked_by)
            values(${randomUUID()},${data.titleId},${doc.id},${doc.document_type},${actor.userId})
            on conflict(title_id,document_id,evidence_type) do nothing
          `;
        }
      }
      const previous = await tx<{ version: number }>`
        select coalesce(max(package_version),0)::int as version
        from bridge_owner_legal_packages where title_id=${data.titleId} and claimant_user_id=${actor.userId}
      `;
      const version = Number(previous[0]?.version ?? 0) + 1;
      const signedAt = new Date().toISOString();
      const signature = {
        signerUserId: actor.userId,
        signerEmail: actor.email,
        signedName: data.signedName,
        declarationVersion: DECLARATION_VERSION,
        consentVersion: CONSENT_VERSION,
        consentText: CONSENT_TEXT,
        consentAcceptedAt: signedAt,
        confirmTruth: data.confirmTruth,
        confirmAuthority: data.confirmAuthority,
        confirmElectronicSignature: data.confirmElectronicSignature,
      };
      const signedPayload = { ...payload, signature };
      const agreement = agreementText(payload, claim.title_name, data.signedName, signedAt);
      const digest = ownershipPackageDigest({
        titleId: data.titleId, packageVersion: version, payload: signedPayload,
        agreement, signedName: data.signedName, declarationVersion: DECLARATION_VERSION, signedAt,
      });
      const packageId = randomUUID();
      await tx`
        insert into bridge_owner_legal_packages
          (id,title_id,claimant_user_id,package_version,payload,generated_agreement,agreement_sha256,
           signed_name,declaration_version,signed_at,submitted_at,status)
        values (${packageId}::uuid,${data.titleId},${actor.userId},${version},
          ${JSON.stringify(signedPayload)}::jsonb,${agreement},${digest},${data.signedName},
          ${DECLARATION_VERSION},${signedAt}::timestamptz,now(),'SUBMITTED')
      `;
      await tx`
        insert into bridge_owner_legal_package_events(package_id,actor_user_id,action,from_status,to_status)
        values(${packageId}::uuid,${actor.userId},'SUBMITTED',null,'SUBMITTED')
      `;
      await tx`
        insert into bridge_owner_legal_intake_events(package_id,actor_user_id,action,from_status,to_status)
        values(${packageId}::uuid,${actor.userId},'SUBMITTED',null,'SUBMITTED')
      `;
      const notificationEventKey = await enqueueOwnerNotification(tx, {
        userId: actor.userId,
        eventKey: `owner-legal-package:${packageId}:submitted`,
        title: claim.title_name,
        status: "Submitted to Super Admin intake",
        detail: "Your signed declaration is recorded. This is intake only, not ownership approval or a rights grant.",
      });
      await writeAudit({actorUserId:actor.userId,action:"owner_legal_submission.package_submitted",entityType:"bridge_owner_legal_package",entityId:packageId,metadata:{titleId:data.titleId,version,packageSha256:digest}},tx);
      return { submitted:true as const, packageId, packageVersion:version, titleStatus:claim.title_status, notificationEventKey };
    });
    await dispatchOwnerNotification(result.notificationEventKey);
    return { submitted: result.submitted, packageId: result.packageId, packageVersion: result.packageVersion, titleStatus: result.titleStatus };
  });

export const listOwnershipLegalReviewQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canReadOwnershipLegalEvidence(actor.internalRole)) throw new Error("Legal Reviewer or Super Admin access required");
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; claimant_user_id: string; claimant_name: string | null;
      claimant_email: string | null; canonical_owner_user_id: string; canonical_owner_name: string | null;
      canonical_owner_email: string | null; package_version: number;
      payload: JsonObject; generated_agreement: string; agreement_sha256: string;
      signed_name: string; declaration_version: string; signed_at: string | Date; submitted_at: string;
      status: string; intake_status: string; integrity_verified?: boolean;
    }>`
      select p.id,p.title_id,t.name as title_name,p.claimant_user_id,
        claimant.display_name as claimant_name,claimant.email as claimant_email,
        t.owner_user_id as canonical_owner_user_id,canonical.display_name as canonical_owner_name,
        canonical.email as canonical_owner_email,p.package_version,p.payload,
        p.generated_agreement,p.agreement_sha256,p.signed_name,p.declaration_version,p.signed_at,p.submitted_at,
        coalesce(ev.to_status,p.status) as status,coalesce(iev.to_status,'SUBMITTED') as intake_status
      from bridge_owner_legal_packages p join bridge_titles t on t.id=p.title_id
      left join bridge_profiles claimant on claimant.user_id=p.claimant_user_id
      left join bridge_profiles canonical on canonical.user_id=t.owner_user_id
      left join lateral (
        select to_status from bridge_owner_legal_package_events
        where package_id=p.id order by created_at desc,id desc limit 1
      ) ev on true
      left join lateral (
        select to_status from bridge_owner_legal_intake_events
        where package_id=p.id order by created_at desc,id desc limit 1
      ) iev on true
      where p.package_version = (
          select max(latest.package_version) from bridge_owner_legal_packages latest
          where latest.title_id=p.title_id and latest.claimant_user_id=p.claimant_user_id
        )
        and (
          (${actor.internalRole === "super_admin"} and coalesce(iev.to_status,'SUBMITTED')='SUBMITTED')
          or
          (${actor.internalRole === "legal_reviewer"} and coalesce(iev.to_status,'SUBMITTED')='ACCEPTED_INTAKE'
            and coalesce(ev.to_status,p.status) in ('SUBMITTED','UNDER_LEGAL_REVIEW'))
          or
          (${actor.internalRole === "admin"})
        )
      order by p.submitted_at asc
    `;
    return {
      packages: rows.map((item) => ({
        ...item,
        integrity_verified: ownershipPackageDigest({
          titleId: item.title_id, packageVersion: item.package_version, payload: item.payload,
          agreement: item.generated_agreement, signedName: item.signed_name,
          declarationVersion: item.declaration_version, signedAt: item.signed_at,
        }) === item.agreement_sha256,
      })),
    };
  });

export const decideOwnershipLegalPackage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    packageId: z.string().uuid(),
    decision: z.enum(["START_REVIEW","REQUEST_CORRECTIONS","APPROVE","REJECT"]),
    reason: z.string().trim().max(2000).default(""),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer role required");
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{
        id:string; claimant_user_id:string; status:string; intake_status:string; title_id:string; package_version:number;
        payload: JsonObject; generated_agreement:string; agreement_sha256:string;
        signed_name:string; declaration_version:string; signed_at:string | Date;
      }>`
        select p.id,p.claimant_user_id,p.title_id,p.package_version,p.payload,p.generated_agreement,
          p.agreement_sha256,p.signed_name,p.declaration_version,p.signed_at,
          coalesce(ev.to_status,p.status) as status,coalesce(iev.to_status,'SUBMITTED') as intake_status
        from bridge_owner_legal_packages p
        left join lateral (
          select to_status from bridge_owner_legal_package_events
          where package_id=p.id order by created_at desc,id desc limit 1
        ) ev on true
        left join lateral (
          select to_status from bridge_owner_legal_intake_events
          where package_id=p.id order by created_at desc,id desc limit 1
        ) iev on true
        where p.id=${data.packageId}::uuid for update of p
      `;
      const item = rows[0];
      if (!item) throw new Error("Package not found");
      if (item.intake_status !== "ACCEPTED_INTAKE") throw new Error("Super Admin must accept intake before independent Legal review");
      const calculatedDigest = ownershipPackageDigest({
        titleId: item.title_id, packageVersion: item.package_version, payload: item.payload,
        agreement: item.generated_agreement, signedName: item.signed_name,
        declarationVersion: item.declaration_version, signedAt: item.signed_at,
      });
      if (calculatedDigest !== item.agreement_sha256) throw new Error("Ownership package integrity check failed; Legal decision blocked");
      if (!canDecideOwnershipLegalPackage({ actorRole: actor.internalRole, actorUserId: actor.userId, claimantUserId: item.claimant_user_id })) {
        throw new Error("Independent Legal review is required; self-review is prohibited");
      }
      const next = {
        START_REVIEW: "UNDER_LEGAL_REVIEW",
        REQUEST_CORRECTIONS: "CORRECTIONS_REQUESTED",
        APPROVE: "APPROVED",
        REJECT: "REJECTED",
      }[data.decision];
      if (data.decision === "REQUEST_CORRECTIONS" && data.reason.length < 8) throw new Error("A detailed correction reason is required");
      if (data.decision === "START_REVIEW" && item.status !== "SUBMITTED") throw new Error("Legal review has already started or this package needs a new version");
      if (data.decision === "REQUEST_CORRECTIONS" && item.status !== "UNDER_LEGAL_REVIEW") throw new Error("Start Legal review before requesting corrections");
      if (["APPROVE","REJECT"].includes(data.decision) && item.status !== "UNDER_LEGAL_REVIEW") throw new Error("Start Legal review before making a final decision");
      if (!["SUBMITTED","UNDER_LEGAL_REVIEW"].includes(item.status)) throw new Error("Package is not in a reviewable state");
      const action = data.decision === "START_REVIEW" ? "LEGAL_REVIEW_STARTED" : data.decision === "REQUEST_CORRECTIONS" ? "CORRECTIONS_REQUESTED" : data.decision;
      await tx`
        insert into bridge_owner_legal_package_events(package_id,actor_user_id,action,from_status,to_status,reason)
        values(${item.id}::uuid,${actor.userId},${action},${item.status},${next},${data.reason || null})
      `;
      const titleRows = await tx<{ name: string }>`select name from bridge_titles where id=${item.title_id} limit 1`;
      const notificationEventKey = await enqueueOwnerNotification(tx, {
        userId: item.claimant_user_id,
        eventKey: `owner-legal-package:${item.id}:legal:${next}`,
        title: titleRows[0]?.name ?? "your film",
        status: next.replaceAll("_", " "),
        detail: data.reason || "The independent Legal Reviewer recorded a decision. Review the next steps in your Creator workspace.",
      });
      await writeAudit({actorUserId:actor.userId,action:"owner_legal_submission.legal_decision",entityType:"bridge_owner_legal_package",entityId:item.id,metadata:{titleId:item.title_id,decision:data.decision,toStatus:next}},tx);
      return { status:next, notificationEventKey };
    });
    await dispatchOwnerNotification(result.notificationEventKey);
    return { status: result.status };
  });


export const decideOwnershipLegalIntake = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    packageId: z.string().uuid(),
    decision: z.enum(["ACCEPT_INTAKE","REQUEST_CORRECTIONS","REJECT"]),
    reason: z.string().trim().max(2000).default(""),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin intake authority required");
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{
        id:string;claimant_user_id:string;title_id:string;title_name:string;intake_status:string;package_version:number;
        payload:JsonObject;generated_agreement:string;agreement_sha256:string;
        signed_name:string;declaration_version:string;signed_at:string | Date;
      }>`
        select p.id,p.claimant_user_id,p.title_id,t.name as title_name,p.package_version,p.payload,p.generated_agreement,
          p.agreement_sha256,p.signed_name,p.declaration_version,p.signed_at,
          coalesce(ev.to_status,'SUBMITTED') as intake_status
        from bridge_owner_legal_packages p
        join bridge_titles t on t.id=p.title_id
        left join lateral (
          select to_status from bridge_owner_legal_intake_events
          where package_id=p.id order by created_at desc,id desc limit 1
        ) ev on true
        where p.id=${data.packageId}::uuid for update of p
      `;
      const item=rows[0];
      if(!item) throw new Error("Package not found");
      const calculatedDigest = ownershipPackageDigest({
        titleId: item.title_id, packageVersion: item.package_version, payload: item.payload,
        agreement: item.generated_agreement, signedName: item.signed_name,
        declarationVersion: item.declaration_version, signedAt: item.signed_at,
      });
      if(calculatedDigest !== item.agreement_sha256) throw new Error("Ownership package integrity check failed; intake decision blocked");
      if(!canDecideOwnershipLegalIntake({ actorRole: actor.internalRole, actorUserId: actor.userId, claimantUserId: item.claimant_user_id })) {
        throw new Error("Super Admin intake authority is required; self-intake is prohibited");
      }
      if(item.intake_status !== "SUBMITTED") throw new Error("Package is not awaiting Super Admin intake");
      if(data.decision==="REQUEST_CORRECTIONS" && data.reason.length<8) throw new Error("A detailed correction reason is required");
      const next=data.decision==="ACCEPT_INTAKE"?"ACCEPTED_INTAKE":data.decision==="REQUEST_CORRECTIONS"?"CORRECTIONS_REQUESTED":"REJECTED";
      const action=data.decision==="ACCEPT_INTAKE"?"ACCEPTED_INTAKE":data.decision==="REQUEST_CORRECTIONS"?"REQUEST_CORRECTIONS":"REJECTED";
      await tx`
        insert into bridge_owner_legal_intake_events(package_id,actor_user_id,action,from_status,to_status,reason)
        values(${item.id}::uuid,${actor.userId},${action},${item.intake_status},${next},${data.reason||null})
      `;
      const notificationEventKey = await enqueueOwnerNotification(tx, {
        userId: item.claimant_user_id,
        eventKey: `owner-legal-package:${item.id}:intake:${next}`,
        title: item.title_name,
        status: next.replaceAll("_", " "),
        detail: data.reason || "Super Admin intake has been recorded. Independent Legal review remains a separate approval gate.",
      });
      await writeAudit({actorUserId:actor.userId,action:"owner_legal_submission.super_admin_intake_decision",entityType:"bridge_owner_legal_package",entityId:item.id,metadata:{titleId:item.title_id,decision:data.decision,toStatus:next}},tx);
      return {status:next, notificationEventKey};
    });
    await dispatchOwnerNotification(result.notificationEventKey);
    return { status: result.status };
  });


export const requestOwnershipLegalEvidenceDownload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ packageId: z.string().uuid(), documentId: z.string().min(16).max(64) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canReadOwnershipLegalEvidence(actor.internalRole)) {
      throw new Error("Confidential Legal Reviewer or Super Admin access required");
    }
    const sql = await getSql();
    const packages = await sql<{
      payload: JsonObject; title_id: string; package_version: number;
      generated_agreement: string; agreement_sha256: string; signed_name: string;
      declaration_version: string; signed_at: string | Date;
    }>`
      select payload,title_id,package_version,generated_agreement,agreement_sha256,
        signed_name,declaration_version,signed_at
      from bridge_owner_legal_packages where id=${data.packageId}::uuid limit 1
    `;
    const item = packages[0];
    if (!item) throw new Error("Legal package not found");
    const calculatedDigest = ownershipPackageDigest({
      titleId: item.title_id, packageVersion: item.package_version, payload: item.payload,
      agreement: item.generated_agreement, signedName: item.signed_name,
      declarationVersion: item.declaration_version, signedAt: item.signed_at,
    });
    if (calculatedDigest !== item.agreement_sha256) throw new Error("Ownership package integrity check failed; evidence download blocked");
    const ids = Array.isArray(item.payload?.evidenceDocumentIds) ? item.payload.evidenceDocumentIds : [];
    if (!item || !ids.includes(data.documentId)) throw new Error("Evidence is not part of this legal package");
    const docs = await sql<{ storage_key: string; file_name: string }>`
      select d.storage_key,d.file_name
      from bridge_creator_documents d
      join bridge_title_document_links l on l.document_id=d.id and l.title_id=${item.title_id}
      where d.id=${data.documentId} and d.status='VERIFIED'
      limit 1
    `;
    if (!docs[0]) throw new Error("Verified linked evidence was not found");
    const { signDownload } = await import("./oci-object-storage.server");
    const signed = await signDownload({ key: docs[0].storage_key, expiresIn: 180 });
    await writeAudit({
      actorUserId: actor.userId,
      action: "owner_legal_submission.evidence_download_signed",
      entityType: "bridge_owner_legal_package",
      entityId: data.packageId,
      metadata: { titleId: item.title_id, documentId: data.documentId },
    });
    return { url: signed.url, fileName: docs[0].file_name, expiresIn: 180 };
  });
