import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission, canMutateTitle } from "./rbac";
import { loadTitle } from "./titles";
import { hasVerifiedMasterAndArtwork } from "./asset-roles";
import { finishedFilmSubmissionBlockers } from "./finished-film-submission-policy";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

const submissionSchema = z.object({
  name: z.string().trim().min(1).max(160),
  synopsis: z.string().trim().min(1).max(4000),
  contentType: z.enum(["FEATURE", "SERIES", "SHORT", "DOCUMENTARY", "OTHER"]),
  originalLanguage: z.string().trim().min(2).max(40),
  countryOfOrigin: z.string().trim().min(2).max(80),
  releaseYear: z.number().int().min(1895).max(2100),
  runtimeMinutes: z.number().int().min(1).max(600),
  rightsLanguages: z.array(z.string().trim().min(2).max(40)).min(1).max(30),
  territories: z.array(z.string().trim().min(2).max(80)).min(1).max(200),
  exploitation: z.array(z.string().trim().min(2).max(80)).min(1).max(30),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
  exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]),
  authorityType: z.enum([
    "RIGHTS_OWNER",
    "PRODUCER",
    "AUTHORIZED_REPRESENTATIVE",
    "DISTRIBUTOR_SALES_AGENT",
    "LICENSEE_WITH_ONWARD_RIGHTS",
    "OTHER",
  ]),
  authorizationEvidenceType: z.enum([
    "RIGHTS_AGREEMENT",
    "CHAIN_OF_TITLE",
    "AUTHORIZATION_LETTER",
    "DISTRIBUTION_AGREEMENT",
    "OTHER",
  ]),
  authorizationConfirmed: z.literal(true),
  buyerChannels: z.array(z.string().trim().min(2).max(80)).max(30),
  screenerMode: z.enum(["NONE", "PRIVATE_BRIDGE", "SECURE_EXTERNAL"]),
  screenerUrl: z.string().url().max(2000).optional(),
}).superRefine((data, ctx) => {
  if (new Date(data.windowEnd) <= new Date(data.windowStart)) {
    ctx.addIssue({ code: "custom", path: ["windowEnd"], message: "Rights end must be after rights start" });
  }
  if (data.screenerMode === "SECURE_EXTERNAL" && !data.screenerUrl) {
    ctx.addIssue({ code: "custom", path: ["screenerUrl"], message: "Secure screener URL is required" });
  }
});

const declarationSchema = z.object({
  titleId: z.string().min(8),
  authorityType: z.enum(["RIGHTS_OWNER","PRODUCER","AUTHORIZED_REPRESENTATIVE","DISTRIBUTOR_SALES_AGENT","LICENSEE_WITH_ONWARD_RIGHTS","OTHER"]),
  authorizationEvidenceType: z.enum(["RIGHTS_AGREEMENT","CHAIN_OF_TITLE","AUTHORIZATION_LETTER","DISTRIBUTION_AGREEMENT","OTHER"]),
  authorizationConfirmed: z.literal(true),
  buyerChannels: z.array(z.string().trim().min(2).max(80)).max(30),
  screenerMode: z.enum(["NONE","PRIVATE_BRIDGE","SECURE_EXTERNAL"]),
  screenerUrl: z.string().url().max(2000).optional(),
}).superRefine((data, ctx) => {
  if (data.screenerMode === "SECURE_EXTERNAL" && !data.screenerUrl) {
    ctx.addIssue({ code: "custom", path: ["screenerUrl"], message: "Secure screener URL is required" });
  }
});

type VerifiedBridgeActor = Awaited<ReturnType<typeof requireVerifiedActor>>;

async function requireFinishedFilmOwner(actor: VerifiedBridgeActor, titleId: string) {
  if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
    throw new Error("Only the rightful Creator or Studio owner can submit a finished film");
  }
  const title = await loadTitle(titleId);
  if (!title || title.ownerAccountType !== actor.accountType ||
      !canMutateTitle(actor, title, "title.update_own", "title.update_own")) {
    throw new Error("Only the rightful title owner can submit this film");
  }
  if (actor.accountType === "independent_creator" && title.ownerUserId !== actor.userId) {
    throw new Error("The Creator account must own this title");
  }
  if (actor.accountType === "studio") {
    if (!title.ownerOrganizationId || actor.organizationId !== title.ownerOrganizationId) {
      throw new Error("The Studio account must belong to the title-owning organization");
    }
    const sql = await getSql();
    const membership = await sql<{ active: boolean }>`
      select exists (
        select 1 from bridge_organization_memberships
        where organization_id = ${title.ownerOrganizationId}
          and user_id = ${actor.userId}
          and status = 'active'
          and membership_role in ('owner','admin')
      ) as active
    `;
    if (!membership[0]?.active) throw new Error("Active Studio owner/admin membership required");
  }
  return title;
}

function isoDate(value: string | Date | null | undefined) {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

export const createRightsReadySubmission = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(submissionSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Only Creator and Studio accounts can create Finished Film drafts");
    }
    assertPermission(actor, "title.create");
    if (actor.accountType === "studio") {
      if (!actor.organizationId) throw new Error("Studio organization membership is required");
      const sql = await getSql();
      const membership = await sql<{ active: boolean }>`
        select exists (
          select 1 from bridge_organization_memberships
          where organization_id = ${actor.organizationId}
            and user_id = ${actor.userId}
            and status = 'active'
            and membership_role in ('owner','admin')
        ) as active
      `;
      if (!membership[0]?.active) throw new Error("Active Studio owner/admin membership required");
    }
    const id = randomBytes(16).toString("hex");
    const slug = `${data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "title"}-${id.slice(0, 6)}`;
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      await tx`
        insert into bridge_titles (
          id, slug, name, original_title, owner_user_id, owner_account_type, owner_organization_id, status,
          synopsis, long_synopsis, language, original_language, year, runtime_minutes,
          content_type, country_of_origin, release_date
        ) values (
          ${id}, ${slug}, ${data.name}, ${data.name}, ${actor.userId}, ${actor.accountType},
          ${actor.accountType === "studio" ? actor.organizationId ?? null : null}, 'DRAFT',
          ${data.synopsis}, ${data.synopsis}, ${data.originalLanguage}, ${data.originalLanguage},
          ${data.releaseYear}, ${data.runtimeMinutes}, ${data.contentType}, ${data.countryOfOrigin},
          make_date(${data.releaseYear}, 1, 1)
        )
      `;
      await tx`
        insert into bridge_rights_grants (
          title_id, grant_type, territories, languages, media, window_start, window_end,
          exclusivity, evidence, status, created_by
        ) values (
          ${id}, 'DISTRIBUTION', ${JSON.stringify(data.territories)}::jsonb,
          ${JSON.stringify(data.rightsLanguages)}::jsonb, ${JSON.stringify(data.exploitation)}::jsonb,
          ${data.windowStart}, ${data.windowEnd}, ${data.exclusivity},
          ${JSON.stringify([{ type: data.authorizationEvidenceType, status: "PENDING_REVIEW" }])}::jsonb,
          'DRAFT', ${actor.userId}
        )
      `;
      await tx`
        insert into bridge_legal_cases (title_id, status, evidence)
        values (${id}, 'PENDING', ${JSON.stringify([{
          authorityType: data.authorityType, evidenceType: data.authorizationEvidenceType,
          authorizationConfirmed: data.authorizationConfirmed, status: "PENDING_EVIDENCE_REVIEW"
        }])}::jsonb)
      `;
      await tx`
        insert into bridge_title_submission_intake (
          title_id, authority_type, authorization_evidence_type, authorization_confirmed,
          buyer_channels, screener_mode, screener_url, submission_status, receipt_reference, submitted_at
        ) values (
          ${id}, ${data.authorityType}, ${data.authorizationEvidenceType}, ${data.authorizationConfirmed},
          ${JSON.stringify(data.buyerChannels)}::jsonb, ${data.screenerMode}, ${data.screenerUrl ?? null},
          'DRAFT', null, null
        )
      `;
      await tx`
        insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note)
        values (${id}, null, 'DRAFT', ${actor.userId}, 'Finished Film draft created; awaiting verified media and private ownership evidence')
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "title.finished_film_draft.create",
        entityType: "bridge_title", entityId: id,
        metadata: { authorityType: data.authorityType, evidenceType: data.authorizationEvidenceType },
      }, tx);
    });
    return { titleId: id, status: "DRAFT" as const, submissionStatus: "DRAFT" as const };
  });

export const saveTitleSubmissionDeclaration = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(declarationSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await requireFinishedFilmOwner(actor, data.titleId);
    if (title.status !== "DRAFT") throw new Error("Owner declarations can only be changed while the title is DRAFT");
    const sql = await getSql();
    const rows = await sql<{ title_id: string }>`
      insert into bridge_title_submission_intake (
        title_id, authority_type, authorization_evidence_type, authorization_confirmed,
        buyer_channels, screener_mode, screener_url, submission_status, receipt_reference, submitted_at
      ) values (
        ${title.id}, ${data.authorityType}, ${data.authorizationEvidenceType}, true,
        ${JSON.stringify(data.buyerChannels)}::jsonb, ${data.screenerMode}, ${data.screenerUrl ?? null},
        'DRAFT', null, null
      )
      on conflict (title_id) do update set
        authority_type = excluded.authority_type,
        authorization_evidence_type = excluded.authorization_evidence_type,
        authorization_confirmed = true,
        buyer_channels = excluded.buyer_channels,
        screener_mode = excluded.screener_mode,
        screener_url = excluded.screener_url,
        updated_at = now()
      where bridge_title_submission_intake.submission_status = 'DRAFT'
      returning title_id
    `;
    if (!rows[0]) throw new Error("This title already has a submitted receipt; its owner declaration is locked");
    await writeAudit({
      actorUserId: actor.userId, action: "title.finished_film_declaration.save",
      entityType: "bridge_title", entityId: title.id,
      metadata: { authorityType: data.authorityType, evidenceType: data.authorizationEvidenceType },
    });
    return { titleId: title.id, submissionStatus: "DRAFT" as const };
  });

export const getFinishedFilmSubmissionStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await requireFinishedFilmOwner(actor, data.titleId);
    const sql = await getSql();
    const [intake] = await sql<{
      submission_status: "DRAFT" | "SUBMITTED";
      receipt_reference: string | null;
      submitted_at: string | Date | null;
      authority_type: string;
      authorization_evidence_type: string;
      authorization_confirmed: boolean;
    }>`
      select submission_status, receipt_reference, submitted_at, authority_type,
        authorization_evidence_type, authorization_confirmed
      from bridge_title_submission_intake where title_id = ${title.id} limit 1
    `;
    const assets = await sql<{ id: string; kind: string; s3_key: string }>`
      select id, kind, s3_key from bridge_assets
      where title_id = ${title.id} and created_by = ${actor.userId}
        and coalesce(byte_size, 0) > 0
    `;
    const evidenceCounts = await sql<{ required: number; received: number }>`
      select count(*) filter (where reviewer_role = 'LEGAL')::int as required,
        count(*) filter (where reviewer_role = 'LEGAL' and status in ('RECEIVED','VERIFIED'))::int as received
      from bridge_title_evidence_requirements where title_id = ${title.id}
    `;
    const required = Number(evidenceCounts[0]?.required ?? 0);
    const received = Number(evidenceCounts[0]?.received ?? 0);
    const verifiedMasterAndPoster = hasVerifiedMasterAndArtwork(assets, title.masterKey, title.posterKey);
    const submissionStatus = intake?.submission_status ?? "NOT_STARTED";
    const blockers = submissionStatus === "SUBMITTED" ? [] : finishedFilmSubmissionBlockers({
      authorizationConfirmed: Boolean(intake?.authorization_confirmed),
      verifiedMasterAndPoster, ownershipEvidenceRequired: required, ownershipEvidenceReceived: received,
    });
    return {
      titleId: title.id, submissionStatus, receiptReference: intake?.receipt_reference ?? null,
      submittedAt: isoDate(intake?.submitted_at), authorityType: intake?.authority_type ?? null,
      authorizationEvidenceType: intake?.authorization_evidence_type ?? null,
      authorizationConfirmed: Boolean(intake?.authorization_confirmed), verifiedMasterAndPoster,
      ownershipEvidenceRequired: required, ownershipEvidenceReceived: received,
      ready: blockers.length === 0, blockers, titleStatus: title.status,
    };
  });

export const submitFinishedFilmForReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await requireFinishedFilmOwner(actor, data.titleId);
    const sql = await getSql();
    const proposedReceipt = `CBF-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${randomBytes(5).toString("hex").toUpperCase()}`;
    return sql.transaction(async (tx) => {
      const [lockedTitle] = await tx<{
        status: string; owner_user_id: string; owner_account_type: string;
        owner_organization_id: string | null; master_key: string | null; poster_key: string | null;
      }>`
        select status, owner_user_id, owner_account_type, owner_organization_id, master_key, poster_key
        from bridge_titles where id = ${title.id} for update
      `;
      if (!lockedTitle) throw new Error("Title not found");
      if (lockedTitle.status !== "DRAFT") throw new Error("A Finished Film receipt can only be issued while the title remains DRAFT");
      if (lockedTitle.owner_account_type !== actor.accountType ||
          (actor.accountType === "independent_creator" && lockedTitle.owner_user_id !== actor.userId) ||
          (actor.accountType === "studio" && (!lockedTitle.owner_organization_id || lockedTitle.owner_organization_id !== actor.organizationId))) {
        throw new Error("Title ownership changed; refresh and retry");
      }
      const [intake] = await tx<{
        submission_status: "DRAFT" | "SUBMITTED"; receipt_reference: string | null;
        authorization_confirmed: boolean;
      }>`
        select submission_status, receipt_reference, authorization_confirmed
        from bridge_title_submission_intake where title_id = ${title.id} for update
      `;
      if (intake?.submission_status === "SUBMITTED") {
        return { titleId: title.id, status: "SUBMITTED" as const, receiptReference: intake.receipt_reference, titleStatus: "DRAFT" as const };
      }
      if (!intake || !intake.authorization_confirmed) throw new Error("Save the rightful owner's authority declaration before submitting");
      const assets = await tx<{ id: string; kind: string; s3_key: string }>`
        select id, kind, s3_key from bridge_assets
        where title_id = ${title.id} and created_by = ${actor.userId}
          and coalesce(byte_size, 0) > 0
      `;
      const evidenceCounts = await tx<{ required: number; received: number }>`
        select count(*) filter (where reviewer_role = 'LEGAL')::int as required,
          count(*) filter (where reviewer_role = 'LEGAL' and status in ('RECEIVED','VERIFIED'))::int as received
        from bridge_title_evidence_requirements where title_id = ${title.id}
      `;
      const required = Number(evidenceCounts[0]?.required ?? 0);
      const received = Number(evidenceCounts[0]?.received ?? 0);
      const verifiedMasterAndPoster = hasVerifiedMasterAndArtwork(assets, lockedTitle.master_key, lockedTitle.poster_key);
      const blockers = finishedFilmSubmissionBlockers({
        authorizationConfirmed: intake.authorization_confirmed, verifiedMasterAndPoster,
        ownershipEvidenceRequired: required, ownershipEvidenceReceived: received,
      });
      if (blockers.length) throw new Error(`Submission is not ready: ${blockers.join(" ")}`);
      const rows = await tx<{ receipt_reference: string }>`
        update bridge_title_submission_intake
        set submission_status = 'SUBMITTED', receipt_reference = ${proposedReceipt}, submitted_at = now(), updated_at = now()
        where title_id = ${title.id} and submission_status = 'DRAFT'
        returning receipt_reference
      `;
      if (!rows[0]) throw new Error("Submission state changed; refresh and retry");
      await writeAudit({
        actorUserId: actor.userId, action: "title.finished_film.submit",
        entityType: "bridge_title", entityId: title.id,
        metadata: { receiptReference: rows[0].receipt_reference, ownershipEvidenceRequired: required, ownershipEvidenceReceived: received },
      }, tx);
      return { titleId: title.id, status: "SUBMITTED" as const, receiptReference: rows[0].receipt_reference, titleStatus: "DRAFT" as const };
    });
  });
