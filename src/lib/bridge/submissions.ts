import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission } from "./rbac";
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

const draftPayloadSchema = z.object({
  name: z.string().max(160).optional(),
  synopsis: z.string().max(4000).optional(),
  contentType: z.string().max(80).optional(),
  originalLanguage: z.string().max(40).optional(),
  rightsLanguages: z.array(z.string().max(40)).max(30).optional(),
  country: z.string().max(80).optional(),
  year: z.string().max(4).optional(),
  runtime: z.string().max(3).optional(),
  territories: z.array(z.string().max(80)).max(200).optional(),
  exploitation: z.array(z.string().max(80)).max(30).optional(),
  windowStart: z.string().max(40).optional(),
  windowEnd: z.string().max(40).optional(),
  exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]).optional(),
  authorityType: z.enum(["RIGHTS_OWNER", "PRODUCER", "AUTHORIZED_REPRESENTATIVE", "DISTRIBUTOR_SALES_AGENT", "LICENSEE_WITH_ONWARD_RIGHTS", "OTHER"]).optional(),
  evidenceType: z.enum(["RIGHTS_AGREEMENT", "CHAIN_OF_TITLE", "AUTHORIZATION_LETTER", "DISTRIBUTION_AGREEMENT", "OTHER"]).optional(),
  buyers: z.array(z.string().max(80)).max(30).optional(),
  screenerMode: z.enum(["NONE", "PRIVATE_BRIDGE", "SECURE_EXTERNAL"]).optional(),
  screenerUrl: z.string().max(2000).optional(),
  confirmed: z.boolean().optional(),
});

type SubmissionActor = Awaited<ReturnType<typeof requireVerifiedActor>>;

function submissionTitleName(payload: z.infer<typeof draftPayloadSchema>): string {
  return payload.name?.trim() || "Untitled film draft";
}

function submissionContentType(value?: string): string {
  if (value === "Series") return "SERIES";
  if (value === "Short") return "SHORT";
  if (value === "Vertical drama") return "OTHER";
  return "FEATURE";
}

async function persistFilmDraft(
  actor: SubmissionActor,
  input: { draftId?: string; step: number; payload: z.infer<typeof draftPayloadSchema> },
) {
  if (!["independent_creator", "studio"].includes(actor.accountType) || actor.internalRole) {
    throw new Error("Only Creator and Studio accounts can save film drafts");
  }
  assertPermission(actor, "title.create");
  const sql = await getSql();
  const snapshot = JSON.stringify({ kind: "film_submission_draft", step: input.step, payload: input.payload });

  if (input.draftId) {
    const rows = await sql<{ id: string; title_id: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null; status: string }>`
      select s.id, s.title_id, s.owner_user_id, t.owner_account_type,
        s.owner_organization_id::text as owner_organization_id, t.status
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id = s.title_id
      where s.id = ${input.draftId}
        and s.submission_status = 'DRAFT'
        and t.status = 'DRAFT'
        and t.archived_at is null
        and (
          (s.owner_user_id = ${actor.userId} and s.owner_organization_id is null
            and t.owner_account_type = 'independent_creator')
          or
          (${actor.accountType === "studio"} and s.owner_organization_id = ${actor.organizationId ?? null}::uuid
            and t.owner_account_type = 'studio'
            and exists (
              select 1 from bridge_organization_memberships m
              where m.organization_id = s.owner_organization_id
                and m.user_id = ${actor.userId} and m.status = 'active'
            ))
        )
      limit 1
    `;
    const row = rows[0];
    if (!row) throw new Error("Draft not found or you no longer have access");
    await sql.transaction(async (tx) => {
      await tx`
        update bridge_title_owner_submissions
        set details = ${snapshot}::jsonb,
            package_snapshot = ${snapshot}::jsonb,
            updated_by = ${actor.userId},
            updated_at = now()
        where id = ${row.id} and submission_status = 'DRAFT'
      `;
      await tx`
        update bridge_titles
        set name = ${submissionTitleName(input.payload)},
            original_title = ${input.payload.name?.trim() || "Untitled film draft"},
            synopsis = ${input.payload.synopsis?.trim() || ""},
            long_synopsis = ${input.payload.synopsis?.trim() || ""},
            language = ${input.payload.originalLanguage || "Malayalam"},
            original_language = ${input.payload.originalLanguage || "Malayalam"},
            year = ${input.payload.year && /^\d{4}$/.test(input.payload.year) ? Number(input.payload.year) : null},
            runtime_minutes = ${input.payload.runtime && /^\d{1,3}$/.test(input.payload.runtime) ? Number(input.payload.runtime) : null},
            content_type = ${submissionContentType(input.payload.contentType)},
            country_of_origin = ${input.payload.country || "India"},
            updated_at = now()
        where id = ${row.title_id} and status = 'DRAFT'
      `;
    });
    return { draftId: row.id, titleId: row.title_id };
  }

  const titleId = randomBytes(16).toString("hex");
  const draftId = randomBytes(16).toString("hex");
  const name = submissionTitleName(input.payload);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "title";
  await sql.transaction(async (tx) => {
    await tx`
      insert into bridge_titles (
        id, slug, name, original_title, owner_user_id, owner_account_type,
        owner_organization_id, status, synopsis, long_synopsis, language,
        original_language, year, runtime_minutes, content_type, country_of_origin
      ) values (
        ${titleId}, ${slug + "-" + titleId.slice(0, 6)}, ${name}, ${name},
        ${actor.userId}, ${actor.accountType},
        ${actor.accountType === "studio" ? actor.organizationId ?? null : null},
        'DRAFT', ${input.payload.synopsis?.trim() || ""}, ${input.payload.synopsis?.trim() || ""},
        ${input.payload.originalLanguage || "Malayalam"}, ${input.payload.originalLanguage || "Malayalam"},
        ${input.payload.year && /^\d{4}$/.test(input.payload.year) ? Number(input.payload.year) : null},
        ${input.payload.runtime && /^\d{1,3}$/.test(input.payload.runtime) ? Number(input.payload.runtime) : null},
        ${submissionContentType(input.payload.contentType)}, ${input.payload.country || "India"}
      )
    `;
    await tx`
      insert into bridge_title_owner_submissions (
        id, title_id, owner_user_id, owner_organization_id, details,
        submission_status, updated_by, created_at, updated_at, package_version, package_snapshot
      ) values (
        ${draftId}, ${titleId}, ${actor.userId},
        ${actor.accountType === "studio" ? actor.organizationId ?? null : null},
        ${snapshot}::jsonb, 'DRAFT', ${actor.userId}, now(), now(), 1, ${snapshot}::jsonb
      )
    `;
    await tx`
      insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note)
      values (${titleId}, null, 'DRAFT', ${actor.userId}, 'film submission draft created')
    `;
  });
  await writeAudit({
    actorUserId: actor.userId,
    action: "title.submission_draft.created",
    entityType: "bridge_title",
    entityId: titleId,
    metadata: { submissionDraftId: draftId },
  });
  return { draftId, titleId };
}

export const getLatestFilmSubmissionDraft = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!["independent_creator", "studio"].includes(actor.accountType) || actor.internalRole) {
      throw new Error("Creator or Studio workspace required");
    }
    const sql = await getSql();
    const rows = await sql<{ id: string; title_id: string; details: unknown; updated_at: string | Date }>`
      select s.id, s.title_id, s.details, s.updated_at
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id = s.title_id
      where s.submission_status = 'DRAFT'
        and t.status = 'DRAFT'
        and t.archived_at is null
        and (
          (s.owner_user_id = ${actor.userId} and s.owner_organization_id is null
            and t.owner_account_type = 'independent_creator')
          or
          (${actor.accountType === "studio"} and s.owner_organization_id = ${actor.organizationId ?? null}::uuid
            and t.owner_account_type = 'studio'
            and exists (
              select 1 from bridge_organization_memberships m
              where m.organization_id = s.owner_organization_id
                and m.user_id = ${actor.userId} and m.status = 'active'
            ))
        )
      order by s.updated_at desc
      limit 1
    `;
    if (!rows[0]) return { draft: null };
    const details = typeof rows[0].details === "string"
      ? JSON.parse(rows[0].details) as { kind?: string; step?: number; payload?: z.infer<typeof draftPayloadSchema> }
      : rows[0].details as { kind?: string; step?: number; payload?: z.infer<typeof draftPayloadSchema> };
    if (!details || details.kind !== "film_submission_draft" || !details.payload) return { draft: null };
    return {
      draft: {
        draftId: rows[0].id,
        titleId: rows[0].title_id,
        step: Math.max(0, Math.min(4, Number(details.step) || 0)),
        payload: details.payload,
        updatedAt: rows[0].updated_at instanceof Date ? rows[0].updated_at.toISOString() : String(rows[0].updated_at),
      },
    };
  });

export const saveFilmSubmissionDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    draftId: z.string().min(8).max(100).optional(),
    step: z.number().int().min(0).max(4),
    payload: draftPayloadSchema,
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    return persistFilmDraft(actor, data);
  });

export const createRightsReadySubmission = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(submissionSchema.extend({ draftId: z.string().min(8).max(100).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!["independent_creator", "studio"].includes(actor.accountType) || actor.internalRole) {
      throw new Error("Only creator and studio accounts can submit titles");
    }
    assertPermission(actor, "title.create");

    const persisted = await persistFilmDraft(actor, {
      draftId: data.draftId,
      step: 4,
      payload: {
        name: data.name,
        synopsis: data.synopsis,
        contentType: data.contentType === "SERIES" ? "Series" : data.contentType === "SHORT" ? "Short" : data.contentType === "OTHER" ? "Vertical drama" : "Film",
        originalLanguage: data.originalLanguage,
        rightsLanguages: data.rightsLanguages,
        country: data.countryOfOrigin,
        year: String(data.releaseYear),
        runtime: String(data.runtimeMinutes),
        territories: data.territories,
        exploitation: data.exploitation,
        windowStart: data.windowStart,
        windowEnd: data.windowEnd,
        exclusivity: data.exclusivity,
        authorityType: data.authorityType,
        evidenceType: data.authorizationEvidenceType,
        buyers: data.buyerChannels,
        screenerMode: data.screenerMode,
        screenerUrl: data.screenerUrl ?? "",
        confirmed: data.authorizationConfirmed,
      },
    });

    const sql = await getSql();
    const titleRows = await sql<{ id: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null; status: string }>`
      select id, owner_user_id, owner_account_type, owner_organization_id::text as owner_organization_id, status
      from bridge_titles where id = ${persisted.titleId} limit 1
    `;
    const title = titleRows[0];
    const ownsTitle = Boolean(title && title.status === "DRAFT" && (
      (actor.accountType === "independent_creator" && title.owner_account_type === "independent_creator"
        && title.owner_user_id === actor.userId && !title.owner_organization_id)
      || (actor.accountType === "studio" && title.owner_account_type === "studio"
        && title.owner_organization_id === (actor.organizationId ?? null))
    ));
    if (!ownsTitle) throw new Error("Draft not found or you no longer have access");

    await sql.transaction(async (tx) => {
      await tx`
        update bridge_titles set
          name = ${data.name}, original_title = ${data.name},
          synopsis = ${data.synopsis}, long_synopsis = ${data.synopsis},
          language = ${data.originalLanguage}, original_language = ${data.originalLanguage},
          year = ${data.releaseYear}, runtime_minutes = ${data.runtimeMinutes},
          content_type = ${data.contentType}, country_of_origin = ${data.countryOfOrigin},
          updated_at = now()
        where id = ${persisted.titleId} and status = 'DRAFT'
      `;

      await tx`
        insert into bridge_rights_grants (
          title_id, grant_type, territories, languages, media, window_start, window_end,
          exclusivity, evidence, status, created_by
        ) values (
          ${persisted.titleId}, 'DISTRIBUTION', ${JSON.stringify(data.territories)}::jsonb,
          ${JSON.stringify(data.rightsLanguages)}::jsonb, ${JSON.stringify(data.exploitation)}::jsonb,
          ${data.windowStart}, ${data.windowEnd}, ${data.exclusivity},
          ${JSON.stringify([{ type: data.authorizationEvidenceType, status: "PENDING_REVIEW" }])}::jsonb,
          'DRAFT', ${actor.userId}
        )
      `;

      await tx`
        insert into bridge_legal_cases (title_id, status, evidence)
        values (
          ${persisted.titleId}, 'PENDING',
          ${JSON.stringify([{
            authorityType: data.authorityType,
            evidenceType: data.authorizationEvidenceType,
            authorizationConfirmed: data.authorizationConfirmed,
            status: "PENDING_EVIDENCE_REVIEW"
          }])}::jsonb
        )
      `;

      await tx`
        insert into bridge_title_submission_intake (
          title_id, authority_type, authorization_evidence_type, authorization_confirmed,
          buyer_channels, screener_mode, screener_url, submitted_at, submitted_by,
          submission_status, updated_at
        ) values (
          ${persisted.titleId}, ${data.authorityType}, ${data.authorizationEvidenceType}, ${data.authorizationConfirmed},
          ${JSON.stringify(data.buyerChannels)}::jsonb, ${data.screenerMode}, ${data.screenerUrl ?? null},
          now(), ${actor.userId}, 'SUBMITTED', now()
        )
        on conflict (title_id) do update set
          authority_type = excluded.authority_type,
          authorization_evidence_type = excluded.authorization_evidence_type,
          authorization_confirmed = excluded.authorization_confirmed,
          buyer_channels = excluded.buyer_channels,
          screener_mode = excluded.screener_mode,
          screener_url = excluded.screener_url,
          submitted_at = now(),
          submitted_by = excluded.submitted_by,
          submission_status = 'SUBMITTED',
          updated_at = now()
      `;

      await tx`
        update bridge_title_owner_submissions
        set details = ${JSON.stringify({ kind: "film_submission_draft", step: 4, payload: data })}::jsonb,
            package_snapshot = ${JSON.stringify({ kind: "film_submission_draft", step: 4, payload: data })}::jsonb,
            submission_status = 'SUBMITTED',
            submitted_at = now(),
            submitted_by = ${actor.userId},
            updated_by = ${actor.userId},
            updated_at = now()
        where id = ${persisted.draftId}
          and title_id = ${persisted.titleId}
          and submission_status = 'DRAFT'
      `;

      await tx`
        insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note)
        values (${persisted.titleId}, 'DRAFT', 'DRAFT', ${actor.userId}, 'submission details saved; independent QC, Legal and Rights review pending')
      `;
    });

    await writeAudit({
      actorUserId: actor.userId,
      action: "title.rights_ready_submission.create",
      entityType: "bridge_title",
      entityId: persisted.titleId,
      metadata: {
        submissionDraftId: persisted.draftId,
        screenerMode: data.screenerMode,
        buyerChannels: data.buyerChannels,
        rightsGrantStatus: "DRAFT",
        legalReviewStatus: "PENDING",
      },
    });
    return { titleId: persisted.titleId, status: "DRAFT" as const };
  });
