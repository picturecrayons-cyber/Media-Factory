import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import type { AccountType, MasterLanguage, TitleStatus } from "./types";
import { MASTER_LANGUAGES, TITLE_STATUSES, type BridgeTitle } from "./types";
import { assertTransition, nextStatus } from "./lifecycle";
import { assertPermission, canMutateTitle, canReadAuditLogs, canReadTitle, hasPermission, hasStaffPermission, isRestrictedStudioMember, isStudioManager, permissionForTransition } from "./rbac";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { loopStageType } from "./loop-lanes";
import { assertBuyerPublishable, getBuyerGateStatus } from "./buyer-visibility";
import {
  isStoryConceptSubmission,
  STORY_CONCEPT_QC_MESSAGE,
} from "./story-concept-credits";
import { submitTitleForQc } from "./title-submission";
import { isObviousTestTitle } from "./test-title";
import { classifyDeletionObjects, type DeletionObjectRef } from "./archived-title-deletion";
import { normalizeCredits, normalizeGenres } from "./title-metadata";

type TitleRow = {
  id: string;
  slug: string;
  name: string;
  name_ml: string | null;
  owner_user_id: string;
  owner_account_type: string;
  owner_organization_id?: string | null;
  status: string;
  synopsis: string;
  language: string;
  master_language?: MasterLanguage | null;
  year: number | null;
  runtime_minutes: number | null;
  licensing_fee_paise: number;
  poster_key: string | null;
  master_key: string | null;
  content_type: string;
  country_of_origin: string | null;
  release_date: string | Date | null;
  credits: Array<{ role?: string; job?: string; name: string }>;
  original_title?: string | null;
  long_synopsis?: string | null;
  genres?: unknown;
  created_at: string | Date;
  updated_at: string | Date;
  archived_at?: string | Date | null;
};

function asIso(v: string | Date | null | undefined): string {
  if (v == null) return "";
  return v instanceof Date ? v.toISOString() : String(v);
}

export function mapTitle(r: TitleRow): BridgeTitle {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    nameMl: r.name_ml,
    ownerUserId: r.owner_user_id,
    ownerAccountType: r.owner_account_type as AccountType,
    ownerOrganizationId: r.owner_organization_id ?? null,
    status: r.status as TitleStatus,
    synopsis: r.synopsis,
    language: r.language,
    masterLanguage: r.master_language ?? null,
    year: r.year,
    runtimeMinutes: r.runtime_minutes,
    licensingFeePaise: Number(r.licensing_fee_paise ?? 0),
    posterKey: r.poster_key,
    masterKey: r.master_key,
    contentType: r.content_type,
    countryOfOrigin: r.country_of_origin,
    releaseDate: r.release_date ? asIso(r.release_date) : null,
    // Legacy records store credits as {job,name}; normalise to {role,name}.
    credits: normalizeCredits(r.credits),
    originalTitle: r.original_title ?? null,
    longSynopsis: r.long_synopsis ?? null,
    genres: normalizeGenres(r.genres),
    createdAt: asIso(r.created_at),
    updatedAt: asIso(r.updated_at),
    archivedAt: r.archived_at ? asIso(r.archived_at) : null,
  };
}

async function hasTitleMergeColumn(sql: Sql): Promise<boolean> {
  const rows = await sql<{ exists: boolean }>`
    select exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'bridge_titles'
        and column_name = 'merged_into_title_id'
    ) as exists
  `;
  return Boolean(rows[0]?.exists);
}

export async function hasTitleArchiveColumn(sql: Sql): Promise<boolean> {
  const rows = await sql<{ exists: boolean }>`
    select exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'bridge_titles' and column_name = 'archived_at') as exists`;
  return Boolean(rows[0]?.exists);
}

async function listCatalog(sql: Sql): Promise<TitleRow[]> {
  const archive = await hasTitleArchiveColumn(sql);
  if (!(await hasTitleMergeColumn(sql))) {
    return archive
      ? sql<TitleRow>`select * from bridge_titles where archived_at is null order by updated_at desc limit 200`
      : sql<TitleRow>`select * from bridge_titles order by updated_at desc limit 200`;
  }
  return archive
    ? sql<TitleRow>`select * from bridge_titles where merged_into_title_id is null and archived_at is null order by updated_at desc limit 200`
    : sql<TitleRow>`select * from bridge_titles where merged_into_title_id is null order by updated_at desc limit 200`;
}

async function listOwned(sql: Sql, userId: string, organizationId: string | null | undefined): Promise<TitleRow[]> {
  const orgId = organizationId || null;
  const mergeColumnAvailable = await hasTitleMergeColumn(sql);
  if (!orgId) {
    return mergeColumnAvailable
      ? sql<TitleRow>`select * from bridge_titles where owner_user_id = ${userId} and merged_into_title_id is null order by updated_at desc limit 200`
      : sql<TitleRow>`select * from bridge_titles where owner_user_id = ${userId} order by updated_at desc limit 200`;
  }
  return mergeColumnAvailable
    ? sql<TitleRow>`
        select t.* from bridge_titles t
        where t.merged_into_title_id is null
          and (
            t.owner_user_id = ${userId}
            or (
              t.owner_account_type = 'studio'
              and t.owner_organization_id = ${orgId}
              and exists (
                select 1 from bridge_organization_memberships m
                where m.organization_id = ${orgId}
                  and m.user_id = ${userId}
                  and m.status = 'active'
              )
            )
          )
        order by t.updated_at desc limit 200
      `
    : sql<TitleRow>`
        select t.* from bridge_titles t
        where t.owner_user_id = ${userId}
          or (
            t.owner_account_type = 'studio'
            and t.owner_organization_id = ${orgId}
            and exists (
              select 1 from bridge_organization_memberships m
              where m.organization_id = ${orgId}
                and m.user_id = ${userId}
                and m.status = 'active'
            )
          )
        order by t.updated_at desc limit 200
      `;
}

function slugify(name: string, id: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "title"}-${id.slice(0, 6)}`;
}

export async function loadTitle(id: string): Promise<BridgeTitle | null> {
  const sql = await getSql();
  const rows = await sql<TitleRow>`
    select t.* from bridge_titles t
    where t.id = ${id}
    limit 1
  `;
  return rows[0] ? mapTitle(rows[0]) : null;
}

export async function recordTransition(
  opts: {
    titleId: string;
    from: TitleStatus | null;
    to: TitleStatus;
    actorUserId: string;
    note?: string;
  },
  transaction?: Sql,
) {
  const sql = transaction ?? (await getSql());
  await sql`
    update bridge_titles set status = ${opts.to}, updated_at = now() where id = ${opts.titleId}
  `;
  await sql`
    insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note)
    values (${opts.titleId}, ${opts.from}, ${opts.to}, ${opts.actorUserId}, ${opts.note ?? null})
  `;
}

export const createTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      name: z.string().min(1).max(160),
      nameMl: z.string().max(160).optional(),
      originalTitle: z.string().max(160).optional(),
      synopsis: z.string().min(20).max(4000).optional(),
      language: z.string().min(2).max(40).optional(),
      additionalLanguages: z.array(z.string().min(2).max(40)).max(20).optional(),
      year: z.number().int().min(1895).max(2100).optional(),
      runtimeMinutes: z.number().int().min(1).max(600).optional(),
      licensingFeePaise: z.number().int().min(0).max(2_000_000_000).optional(),
      contentType: z.string().min(1).max(80).optional(),
      countryOfOrigin: z.string().max(80).optional(),
      releaseDate: z.string().max(40).optional(),
      director: z.string().max(160).optional(),
      producer: z.string().max(200).optional(),
      cast: z.array(z.string().min(1).max(160)).max(100).optional(),
      genres: z.array(z.string().min(1).max(80)).max(20).optional(),
      credits: z.array(z.object({
        role: z.string().min(1).max(80).optional(),
        job: z.string().min(1).max(80).optional(),
        name: z.string().min(1).max(200),
      }).refine((c) => Boolean(c.role ?? c.job), "credit role or job is required")).max(200).optional(),
      territories: z.array(z.string().min(2).max(80)).min(1).max(250).optional(),
      rightsLanguages: z.array(z.string().min(2).max(40)).min(1).max(20).optional(),
      media: z.array(z.string().min(2).max(40)).min(1).max(20).optional(),
      windowStart: z.string().max(40).optional(),
      windowEnd: z.string().max(40).optional(),
      exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]).optional(),
      holdbacks: z.array(z.string().min(1).max(120)).max(50).optional(),
      sublicensingAllowed: z.boolean().optional(),
      promotionalRights: z.boolean().optional(),
      rightsBasis: z.enum(["OWNER", "EXCLUSIVE_LICENSEE", "AUTHORIZED_DISTRIBUTOR", "PRODUCER_AUTHORITY"]).optional(),
      authorizationAttested: z.boolean().optional(),
      authorizationEvidenceType: z.enum(["RIGHTS_AGREEMENT", "CHAIN_OF_TITLE", "AUTHORIZATION_LETTER", "DISTRIBUTION_AGREEMENT", "OTHER"]).optional(),
      publicSubmission: z.boolean().optional(),
      screenerAccess: z.enum(["BRIDGE_PRIVATE_SCREENER", "SCREENER_PENDING"]).optional(),
      intendedDestinations: z.array(z.string().min(2).max(80)).min(1).max(20).optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, actor.internalRole ? "title.ingest_internal" : "title.create");
    const id = randomBytes(16).toString("hex");
    const slug = slugify(data.name, id);
    const sql = await getSql();
    const isPublicSubmission = data.publicSubmission === true;

    if (isPublicSubmission) {
      if (
        !data.territories?.length ||
        !data.rightsLanguages?.length ||
        !data.media?.length ||
        !data.windowStart ||
        !data.windowEnd ||
        !data.rightsBasis ||
        !data.authorizationEvidenceType ||
        data.authorizationAttested !== true ||
        !data.intendedDestinations?.length
      ) {
        throw new Error("Complete the rights package and authorization evidence details before submitting.");
      }
      const windowStart = new Date(data.windowStart);
      const windowEnd = new Date(data.windowEnd);
      if (!Number.isFinite(windowStart.getTime()) || !Number.isFinite(windowEnd.getTime()) || windowEnd <= windowStart) {
        throw new Error("Rights window dates are invalid.");
      }
    }

    const authorityType = {
      OWNER: "RIGHTS_OWNER",
      EXCLUSIVE_LICENSEE: "LICENSEE_WITH_ONWARD_RIGHTS",
      AUTHORIZED_DISTRIBUTOR: "DISTRIBUTOR_SALES_AGENT",
      PRODUCER_AUTHORITY: "PRODUCER",
    } as const;
    const rightsPackage = isPublicSubmission ? {
      territories: data.territories!,
      languages: data.rightsLanguages!,
      media: data.media!,
      windowStart: data.windowStart!,
      windowEnd: data.windowEnd!,
      rightsBasis: data.rightsBasis!,
      evidenceType: data.authorizationEvidenceType!,
      destinations: data.intendedDestinations!,
    } : null;

    await sql.transaction(async (tx) => {
      await tx`
        insert into bridge_titles (
          id, slug, name, name_ml, owner_user_id, owner_account_type, status,
          synopsis, language, year, runtime_minutes, licensing_fee_paise,
          content_type, country_of_origin, release_date, credits, owner_organization_id,
          original_title, genres
        ) values (
          ${id}, ${slug}, ${data.name}, ${data.nameMl ?? null}, ${actor.userId}, ${actor.accountType},
          ${"DRAFT"}, ${data.synopsis ?? ""}, ${data.language ?? "Malayalam"},
          ${data.year ?? null}, ${data.runtimeMinutes ?? null}, ${data.licensingFeePaise ?? 0},
          ${loopStageType(data.contentType)}, ${data.countryOfOrigin ?? null},
          ${data.releaseDate ?? null}, ${JSON.stringify(normalizeCredits([
            ...(data.director ? [{ role: "Director", name: data.director }] : []),
            ...(data.producer ? [{ role: "Producer", name: data.producer }] : []),
            ...(data.cast ?? []).map((name) => ({ role: "Cast", name })),
            ...(data.credits ?? []),
          ]))}::jsonb, ${actor.accountType === "studio" ? actor.organizationId ?? null : null},
          ${data.originalTitle?.trim() || null}, ${JSON.stringify(normalizeGenres(data.genres))}::jsonb
        )
      `;

      if (rightsPackage) {
        const evidence = JSON.stringify([{
          type: "AUTHORIZATION_ATTESTATION",
          rightsBasis: rightsPackage.rightsBasis,
          authorizationConfirmed: true,
        }]);
        await tx`
          insert into bridge_rights_grants (
            title_id, territories, languages, media, window_start, window_end,
            exclusivity, holdbacks, sublicensing_allowed, promotional_rights,
            restrictions, evidence, status, created_by
          ) values (
            ${id}, ${JSON.stringify(rightsPackage.territories)}::jsonb,
            ${JSON.stringify(rightsPackage.languages)}::jsonb,
            ${JSON.stringify(rightsPackage.media)}::jsonb,
            ${rightsPackage.windowStart}, ${rightsPackage.windowEnd},
            ${data.exclusivity ?? "NON_EXCLUSIVE"},
            ${JSON.stringify(data.holdbacks ?? [])}::jsonb,
            ${data.sublicensingAllowed ?? false}, ${data.promotionalRights ?? false},
            '[]'::jsonb, ${evidence}::jsonb, 'DRAFT', ${actor.userId}
          )
        `;

        await tx`
          insert into bridge_title_submission_intake (
            title_id, authority_type, authorization_evidence_type,
            authorization_confirmed, buyer_channels, screener_mode, screener_url
          ) values (
            ${id}, ${authorityType[rightsPackage.rightsBasis]},
            ${rightsPackage.evidenceType}, true,
            ${JSON.stringify(rightsPackage.destinations)}::jsonb,
            'NONE', null
          )
        `;
      }

      await recordTransition({
        titleId: id,
        from: null,
        to: "DRAFT",
        actorUserId: actor.userId,
        note: isPublicSubmission ? "public title intake received; rights and evidence review pending" : "created",
      }, tx);
      await writeAudit({
        actorUserId: actor.userId,
        action: isPublicSubmission ? "title.public_submission" : "title.create",
        entityType: "bridge_title",
        entityId: id,
        metadata: { publicSubmission: isPublicSubmission, rightsGrantStatus: isPublicSubmission ? "DRAFT" : undefined },
      }, tx);
    });
    const title = await loadTitle(id);
    if (!title) throw new Error("Title create failed");
    return { title, submission: isPublicSubmission };
  });

export const listTitles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    let rows: TitleRow[] = [];
    if (actor.internalRole && hasPermission(actor, "title.read_catalog")) {
      rows = await listCatalog(sql);
    } else if (actor.accountType === "buyer") {
      assertPermission(actor, "title.read_catalog");
      const archiveCol = await hasTitleArchiveColumn(sql);
      if (archiveCol) {
        rows = await sql<TitleRow>`
          select t.* from bridge_titles t
          where t.archived_at is null
            and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
            and public.bridge_title_buyer_visibility(t.id)
          order by t.updated_at desc limit 200`;
      } else if (await hasTitleMergeColumn(sql)) {
        rows = await sql<TitleRow>`
          select t.* from bridge_titles t
          where t.merged_into_title_id is null
            and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
            and public.bridge_title_buyer_visibility(t.id)
          order by t.updated_at desc limit 200
        `;
      } else {
        rows = await sql<TitleRow>`
          select t.* from bridge_titles t
          where t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
            and public.bridge_title_buyer_visibility(t.id)
          order by t.updated_at desc limit 200
        `;
      }
    } else {
      assertPermission(actor, "title.read_own");
      rows = await listOwned(sql, actor.userId, actor.accountType === "studio" && isStudioManager(actor) ? actor.organizationId : null);
    }
    // One batched poster lookup for the whole library (was one assets
    // request per card, leaving every card stuck on "Loading poster…").
    const posterByTitle = new Map<string, string>();
    try {
      const titleIds = rows.map((row) => row.id);
      if (titleIds.length > 0) {
        const posters = await sql<{ id: string; title_id: string }>`
          select distinct on (a.title_id) a.id, a.title_id
          from bridge_assets a
          join bridge_titles t on t.id = a.title_id
          where a.title_id = any(${titleIds}::text[])
            and a.kind in ('poster_vertical','poster')
            and coalesce(a.byte_size,0) > 0
            -- Archived artwork (e.g. archived duplicates) must never be
            -- picked for a library card; schema-safe where the column
            -- does not exist yet.
            and (to_jsonb(a)->>'archived_at') is null
          -- Library cards are vertical slots: vertical artwork only, never
          -- thumbnail/poster_horizontal swapped in for speed. The sealed
          -- current poster pointer wins first, then web-sized vertical
          -- derivatives within the correct orientation.
          order by a.title_id,
            case when t.poster_key is not null
              and (a.s3_key = t.poster_key
                or t.poster_key = a.s3_key || '.verified/' || a.id::text)
              then 0 else 1 end,
            case when a.byte_size <= 1048576 then 0 else 1 end,
            case a.kind when 'poster_vertical' then 0 else 1 end,
            a.byte_size asc, a.created_at desc`;
        for (const p of posters) posterByTitle.set(p.title_id, p.id);
      }
    } catch (error) { console.error("[bridge] poster batch lookup failed", error); }
    const buyerView = actor.accountType === "buyer" && !actor.internalRole;
    return { titles: rows.flatMap((row) => {
      try {
        const mapped = mapTitle(row);
        // Buyer catalogue DTO: never ship storage keys or owner identity.
        const safe = buyerView
          ? { ...mapped, ownerUserId: "", ownerOrganizationId: null, posterKey: null, masterKey: null }
          : mapped;
        return [{ ...safe, posterAssetId: posterByTitle.get(row.id) ?? null }];
      } catch (error) {
        console.error("[bridge] skipped unreadable title", row?.id, error);
        return [];
      }
    }) };
  });

export const getTitle = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.id);
    if (!title) throw new Error("Not found");
    const sql = await getSql();
    const buyerView = actor.accountType === "buyer" && !actor.internalRole;
    const investorView = actor.accountType === "investor" && !actor.internalRole;
    const privateView = buyerView || investorView;
    if (buyerView) {
      // A published status alone is not enough: re-check every publication gate
      // on direct listing access, not only when the catalogue is queried.
      await assertBuyerPublishable(title.id);
    } else if (actor.accountType === "investor" && !actor.internalRole) {
      const assigned = await sql<{ id: string }>
        `select id from bridge_title_investors where title_id = ${title.id} and investor_user_id = ${actor.userId} limit 1`;
      if (!assigned[0]) throw new Error("Not found");
    } else if (!canReadTitle(actor, title)) {
      throw new Error("Not found");
    }
    // Buyer listings are not an operational workspace. Do not return internal
    // lifecycle notes, actor IDs, or storage object keys to a buyer session.
    const events = privateView ? [] : await sql<{
      from_status: string | null;
      to_status: string;
      actor_user_id: string;
      note: string | null;
      created_at: string | Date;
    }>`
      select from_status, to_status, actor_user_id, note, created_at
      from bridge_title_events where title_id = ${title.id} order by created_at asc
    `;
    return {
      title: privateView
        ? { ...title, ownerUserId: "", ownerOrganizationId: null, posterKey: null, masterKey: null }
        : title,
      events: events.map((e) => ({
        from: e.from_status,
        to: e.to_status,
        actorUserId: e.actor_user_id,
        note: e.note,
        createdAt: asIso(e.created_at),
      })),
    };
  });

export const updateTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.string().min(8),
      name: z.string().min(1).max(160).optional(),
      nameMl: z.string().max(160).optional(),
      synopsis: z.string().max(4000).optional(),
      language: z.string().min(2).max(40).optional(),
      masterLanguage: z.enum(MASTER_LANGUAGES).nullable().optional(),
      year: z.number().int().min(1895).max(2100).nullable().optional(),
      runtimeMinutes: z.number().int().min(1).max(600).nullable().optional(),
      licensingFeePaise: z.number().int().min(0).max(2_000_000_000).optional(),
      contentType: z.string().min(1).max(80).optional(),
      originalTitle: z.string().max(160).nullable().optional(),
      genres: z.array(z.string().min(1).max(80)).max(20).optional(),
      credits: z.array(z.object({
        role: z.string().min(1).max(80).optional(),
        job: z.string().min(1).max(80).optional(),
        name: z.string().min(1).max(200),
      }).refine((c) => Boolean(c.role ?? c.job), "credit role or job is required")).max(200).optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.id);
    if (!title) throw new Error("Not found");
    const owns = !actor.internalRole && canMutateTitle(actor, title, "title.update_own", "title.license");
    if (!canMutateTitle(actor, title, "title.update_own", "title.license"))
      throw new Error("Forbidden");
    if (
      owns &&
      title.status !== "DRAFT" &&
      title.status !== "UPLOADING" &&
      title.status !== "PREPARING"
    ) {
      throw new Error("Title is locked after prepare");
    }
    if (isRestrictedStudioMember(actor) && data.licensingFeePaise !== undefined)
      throw new Error("Forbidden");
    const sql = await getSql();
    await sql`
      update bridge_titles set
        name = ${data.name ?? title.name},
        name_ml = ${data.nameMl ?? title.nameMl},
        synopsis = ${data.synopsis ?? title.synopsis},
        language = ${data.language ?? title.language},
        master_language = ${data.masterLanguage === undefined ? title.masterLanguage ?? null : data.masterLanguage},
        year = ${data.year === undefined ? title.year : data.year},
        runtime_minutes = ${data.runtimeMinutes === undefined ? title.runtimeMinutes : data.runtimeMinutes},
        licensing_fee_paise = ${data.licensingFeePaise ?? title.licensingFeePaise},
        content_type = ${data.contentType ? loopStageType(data.contentType) : title.contentType},
        original_title = ${data.originalTitle === undefined ? title.originalTitle ?? null : data.originalTitle?.trim() || null},
        genres = ${JSON.stringify(data.genres === undefined ? title.genres ?? [] : normalizeGenres(data.genres))}::jsonb,
        credits = ${JSON.stringify(data.credits === undefined ? title.credits : normalizeCredits(data.credits))}::jsonb,
        updated_at = now()
      where id = ${title.id}
    `;
    await writeAudit({
      actorUserId: actor.userId,
      action: "title.update",
      entityType: "bridge_title",
      entityId: title.id,
    });
    const next = await loadTitle(title.id);
    return { title: next };
  });

async function assertLicensingReady(titleId: string) {
  const sql = await getSql();
  const rows = await sql<{
    metadata_ok: boolean;
    rights_ok: boolean;
    rights_evidence_ok: boolean;
    legal_ok: boolean;
    legal_evidence_ok: boolean;
    qc_ok: boolean;
    screener_ok: boolean;
    master_ok: boolean;
    poster_ok: boolean;
    package_ok: boolean;
  }>`
    select
      (
        nullif(trim(t.name), '') is not null
        and nullif(trim(t.synopsis), '') is not null
        and nullif(trim(t.language), '') is not null
        and t.content_type is not null
      ) as metadata_ok,
      exists (
        select 1 from bridge_rights_grants r
        where r.title_id = t.id
          and r.status = 'VALID'
          and jsonb_array_length(r.territories) > 0
          and jsonb_array_length(r.languages) > 0
          and jsonb_array_length(r.media) > 0
          and r.window_start is not null
          and r.window_end is not null
          and r.window_end > now()
      ) as rights_ok,
      exists (
        select 1 from bridge_rights_grants r
        where r.title_id = t.id
          and r.status = 'VALID'
          and exists (
            select 1 from jsonb_array_elements(r.evidence) e
            where coalesce(e->>'type', '') not in ('RIGHTS_BASIS', 'AUTHORIZATION_ATTESTATION')
          )
      ) as rights_evidence_ok,
      exists (
        select 1 from bridge_legal_cases l
        where l.title_id = t.id and l.status = 'APPROVED'
      ) as legal_ok,
      exists (
        select 1 from bridge_legal_cases l
        where l.title_id = t.id
          and l.status = 'APPROVED'
          and exists (
            select 1 from jsonb_array_elements(l.evidence) e
            where coalesce(e->>'type', '') not in ('AUTHORIZATION_ATTESTATION', 'RIGHTS_BASIS')
          )
      ) as legal_evidence_ok,
      exists (
        select 1 from bridge_qc_cases q
        where q.title_id = t.id and q.status = 'PASSED'
      ) as qc_ok,
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id and a.kind = 'screener' and coalesce(a.byte_size, 0) > 0
      ) as screener_ok,
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id and a.kind = 'master' and coalesce(a.byte_size, 0) > 0
          and t.master_key is not null and a.s3_key = t.master_key
      ) as master_ok,
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id and a.kind in ('poster', 'poster_vertical') and coalesce(a.byte_size, 0) > 0
          and t.poster_key is not null and a.s3_key = t.poster_key
      ) as poster_ok,
      exists (
        select 1 from bridge_destination_packages p
        where p.title_id = t.id and p.readiness_state in ('HOLD', 'READY')
      ) as package_ok
    from bridge_titles t
    where t.id = ${titleId}
    limit 1
  `;
  const row = rows[0];
  if (!row) throw new Error("Title not found");
  const missing = [
    ["metadata", row.metadata_ok],
    ["rights grant", row.rights_ok],
    ["rights evidence", row.rights_evidence_ok],
    ["legal approval", row.legal_ok],
    ["legal evidence", row.legal_evidence_ok],
    ["QC pass", row.qc_ok],
    ["private screener", row.screener_ok],
    ["verified master", row.master_ok],
    ["required artwork", row.poster_ok],
    ["destination package", row.package_ok],
  ].filter(([, ok]) => !ok).map(([name]) => name);
  if (missing.length) {
    throw new Error(`LICENSING_READY blocked: ${missing.join(", ")}`);
  }
  await sql`
    update bridge_titles
    set rights_submission_status = 'READY', updated_at = now()
    where id = ${titleId}
  `;
}

export const advanceTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.string().min(8),
      to: z.enum(TITLE_STATUSES),
      note: z.string().max(500).optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.id);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    if (data.to === "LICENSED") {
      throw new Error("LICENSED is granted only after a captured Razorpay payment");
    }
    if (["RIGHTS_REVIEW", "LICENSING_READY"].includes(data.to))
      throw new Error("Use the recorded QC or legal review action");
    assertTransition(title.status, data.to);
    const perm = permissionForTransition(title.status, data.to);
    if (!perm) throw new Error("Transition is not available");
    assertPermission(actor, perm);
    if (
      perm === "title.advance_upload" &&
      title.ownerUserId !== actor.userId &&
      !canMutateTitle(actor, title, perm, perm)
    ) {
      throw new Error("Forbidden");
    }
    const expected = nextStatus(title.status);
    if (expected !== data.to) throw new Error("Illegal title transition");
    const sql = await getSql();
    const [kind] = await sql<{ submission_type: string | null }>`
      select submission_type from bridge_titles where id = ${title.id} limit 1
    `;
    if (isStoryConceptSubmission(kind?.submission_type)) {
      throw new Error(STORY_CONCEPT_QC_MESSAGE);
    }
    if (data.to === "QC_REVIEW") {
      return submitTitleForQc(sql, title, actor.userId, data.note);
    }
    return sql.transaction(async (tx) => {
      const [locked] = await tx<{
        status: string;
      }>`select status from bridge_titles where id=${title.id} for update`;
      if (!locked || locked.status !== title.status)
        throw new Error("Title changed; refresh before retrying");
      await recordTransition(
        {
          titleId: title.id,
          from: title.status,
          to: data.to,
          actorUserId: actor.userId,
          note: data.note,
        },
        tx,
      );
      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "title.advance",
          entityType: "bridge_title",
          entityId: title.id,
          metadata: { from: title.status, to: data.to },
        },
        tx,
      );
      return { title: { ...title, status: data.to } };
    });
  });

export const listAuditLogs = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!canReadAuditLogs(actor)) throw new Error("Forbidden");
    const sql = await getSql();
    const rows = await sql<{
      id: number;
      actor_user_id: string;
      action: string;
      entity_type: string;
      entity_id: string | null;
      metadata: string;
      created_at: string | Date;
    }>`
      select id, actor_user_id, action, entity_type, entity_id, metadata, created_at
      from bridge_audit_logs order by created_at desc limit 100
    `;
    return {
      logs: rows.map((r) => ({
        id: Number(r.id),
        actorUserId: r.actor_user_id,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        metadata: r.metadata,
        createdAt: asIso(r.created_at),
      })),
    };
  });

async function requireSuperAdmin(userId: string) {
  const actor = await requireVerifiedActor(userId);
  if (!actor.emailVerified || actor.internalRole !== "super_admin") throw new Error("Super Admin only");
  return actor;
}

/** Archive obvious test/internal titles only. Reversible, never deletes.
 * Server re-checks every name so real catalogue titles cannot be archived
 * through this path even if the client list is tampered with. */
export const archiveTestTitles = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleIds: z.array(z.string().min(8)).min(1).max(100), confirm: z.literal(true) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireSuperAdmin(context.userId);
    const sql = await getSql();
    if (!(await hasTitleArchiveColumn(sql))) throw new Error("Archive migration not applied yet (20261219120000_bridge_title_archive)");
    const archived: string[] = [];
    const skipped: string[] = [];
    for (const id of data.titleIds) {
      const title = await loadTitle(id);
      if (!title || title.archivedAt || !isObviousTestTitle(title.name) || PROTECTED_TITLE_STATUSES.has(title.status)) { skipped.push(title?.name ?? id); continue; }
      await sql`update bridge_titles set archived_at = now(), archived_by = ${actor.userId}, updated_at = now() where id = ${id} and archived_at is null`;
      await writeAudit({ actorUserId: actor.userId, action: "title.archived_test_cleanup", entityType: "bridge_title", entityId: id, metadata: { name: title.name, status: title.status } });
      archived.push(title.name);
    }
    return { archived, skipped };
  });

export const listArchivedTitles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    await requireSuperAdmin(context.userId);
    const sql = await getSql();
    if (!(await hasTitleArchiveColumn(sql))) return { titles: [] as BridgeTitle[], migrationApplied: false };
    const rows = await sql<TitleRow>`select * from bridge_titles where archived_at is not null order by archived_at desc limit 200`;
    return { titles: rows.map(mapTitle), migrationApplied: true };
  });

export const unarchiveTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireSuperAdmin(context.userId);
    const sql = await getSql();
    if (!(await hasTitleArchiveColumn(sql))) throw new Error("Archive migration not applied yet");
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    await sql`update bridge_titles set archived_at = null, archived_by = null, updated_at = now() where id = ${data.titleId}`;
    await writeAudit({ actorUserId: actor.userId, action: "title.unarchived", entityType: "bridge_title", entityId: data.titleId, metadata: { name: title.name } });
    return { ok: true, name: title.name };
  });

/** Draft/test titles Super Admin may delete from the catalog. Review,
 * licensing and published titles are never eligible through this path. */
const DELETABLE_DRAFT_STATUSES = new Set(["DRAFT", "PREPARING", "UPLOADING"]);
const PROTECTED_TITLE_STATUSES = new Set(["QC_REVIEW", "RIGHTS_REVIEW", "LICENSING_READY", "PUBLISHED", "LIVE", "APPROVED"]);
function isDeletableDraft(title: BridgeTitle): boolean {
  if (PROTECTED_TITLE_STATUSES.has(title.status)) return false;
  return DELETABLE_DRAFT_STATUSES.has(title.status) || isObviousTestTitle(title.name);
}

/** Delete one draft/test title from the catalog (soft delete / archive).
 * Reversible from Archived titles; storage files are kept. Super Admin
 * only, explicit confirm, audit recorded. */
export const archiveDraftTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), confirm: z.literal(true) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireSuperAdmin(context.userId);
    const sql = await getSql();
    if (!(await hasTitleArchiveColumn(sql))) throw new Error("Archive migration not applied yet");
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    if (title.archivedAt) return { ok: true, name: title.name, alreadyArchived: true };
    if (!isDeletableDraft(title)) {
      throw new Error("Only draft or test titles can be deleted here. Titles in review, licensing or published stay in the catalog.");
    }
    const updated = await sql<{ id: string }>`update bridge_titles set archived_at = now(), archived_by = ${actor.userId}, updated_at = now() where id = ${data.titleId} and archived_at is null and status = ${title.status} and name = ${title.name} returning id`;
    if (!updated.length) throw new Error("This title changed just now. Refresh and check it again before deleting.");
    await writeAudit({
      actorUserId: actor.userId,
      action: "title.deleted_draft_archive",
      entityType: "bridge_title",
      entityId: data.titleId,
      metadata: { name: title.name, status: title.status, testTitle: isObviousTestTitle(title.name), reversible: true },
    });
    return { ok: true, name: title.name, alreadyArchived: false };
  });

type ArchivedDeletionEntry = {
  title: BridgeTitle;
  blockers: string[];
  assetCount: number;
  assetBytes: number;
  exclusiveObjects: DeletionObjectRef[];
  sharedObjects: DeletionObjectRef[];
};

/** Deletion manifest for archived titles (Abijith confirmed permanent
 * deletion of the 13 archived test titles, 2026-12-20). Fail-closed:
 * only archived draft/test titles with no licence, no Loop publication
 * and no legal/commercial hold are eligible. Storage objects referenced
 * by any title outside the eligible set are shared and preserved; audit
 * logs are never deleted. */
async function buildArchivedDeletionManifest(sql: Sql, requestedIds: string[] | null): Promise<ArchivedDeletionEntry[]> {
  const rows = requestedIds?.length
    ? await sql<TitleRow>`select * from bridge_titles where archived_at is not null and id = any(${requestedIds}) order by archived_at desc limit 200`
    : await sql<TitleRow>`select * from bridge_titles where archived_at is not null order by archived_at desc limit 200`;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const assets = await sql<{ id: string; title_id: string; s3_key: string | null; verified_object_key: string | null; storage_bucket: string | null; byte_size: number | string | null; legal_hold: string | null; commercial_hold: string | null; storage_policy: string | null; storage_business_state: string | null }>`
    select id, title_id, s3_key,
      to_jsonb(bridge_assets)->>'verified_object_key' as verified_object_key,
      to_jsonb(bridge_assets)->>'storage_bucket' as storage_bucket,
      byte_size,
      to_jsonb(bridge_assets)->>'legal_hold' as legal_hold,
      to_jsonb(bridge_assets)->>'commercial_hold' as commercial_hold,
      to_jsonb(bridge_assets)->>'storage_policy' as storage_policy,
      to_jsonb(bridge_assets)->>'storage_business_state' as storage_business_state
    from bridge_assets where title_id = any(${ids})`;
  const licenceRows = await sql<{ title_id: string; n: number }>`select title_id, count(*)::int as n from bridge_title_licenses where title_id = any(${ids}) group by title_id`;
  const publicationRows = await sql<{ bridge_title_id: string; n: number }>`select bridge_title_id, count(*)::int as n from bridge_loop_publications where bridge_title_id = any(${ids}) group by bridge_title_id`;
  const licences = new Map(licenceRows.map((r) => [r.title_id, Number(r.n)]));
  const publications = new Map(publicationRows.map((r) => [r.bridge_title_id, Number(r.n)]));
  // Assets referenced by the production register keep their objects.
  const productionAssetIds = new Set<string>();
  const productionFilePaths = new Set<string>();
  // Existence-gated: an absent register is fine, but a query failure or
  // timeout on an existing register must fail closed, never read as
  // "no production references".
  const productionTable = await sql<{ exists: boolean }>`
    select exists (select 1 from information_schema.tables
      where table_schema = 'public' and table_name = 'bridge_production_assets') as exists`;
  if (productionTable[0]?.exists) {
    const production = await sql<{ source_asset_id: string }>`
      select distinct tags->>'source_asset_id' as source_asset_id
      from bridge_production_assets
      where tags->>'source_asset_id' = any(${assets.map((a) => a.id)})`;
    for (const r of production) if (r.source_asset_id) productionAssetIds.add(r.source_asset_id);
    const productionPaths = await sql<{ file_path: string | null }>`
      select distinct to_jsonb(bridge_production_assets)->>'file_path' as file_path
      from bridge_production_assets
      where to_jsonb(bridge_production_assets)->>'file_path' is not null`;
    for (const r of productionPaths) if (r.file_path) productionFilePaths.add(r.file_path);
  }

  const entries: ArchivedDeletionEntry[] = rows.map((row) => {
    const title = mapTitle(row);
    const titleAssets = assets.filter((a) => a.title_id === title.id);
    const blockers: string[] = [];
    if (!isDeletableDraft(title)) blockers.push("not an archived draft/test title (review, licensing or published titles are protected)");
    if ((licences.get(title.id) ?? 0) > 0) blockers.push("licence records exist");
    if ((publications.get(title.id) ?? 0) > 0) blockers.push("Loop publication record exists");
    if (titleAssets.some((a) => a.legal_hold === "true" || a.commercial_hold === "true")) blockers.push("legal/commercial hold on an asset");
    if (titleAssets.some((a) => ["NO_ARCHIVE", "NO_DELETE", "PRESERVATION"].includes(a.storage_policy ?? "") || a.storage_business_state === "PRESERVATION")) blockers.push("NO_DELETE/PRESERVATION storage policy on an asset");
    return {
      title,
      blockers,
      assetCount: titleAssets.length,
      assetBytes: titleAssets.reduce((sum, a) => sum + Number(a.byte_size ?? 0), 0),
      exclusiveObjects: [],
      sharedObjects: [],
    };
  });

  const eligibleIds = entries.filter((e) => !e.blockers.length).map((e) => e.title.id);
  if (eligibleIds.length) {
    const outsideAssetKeys = await sql<{ s3_key: string | null; verified_object_key: string | null }>`
      select s3_key, to_jsonb(bridge_assets)->>'verified_object_key' as verified_object_key
      from bridge_assets where title_id <> all(${eligibleIds})`;
    const outsideTitleKeys = await sql<{ poster_key: string | null; master_key: string | null }>`
      select poster_key, master_key from bridge_titles where id <> all(${eligibleIds})`;
    const outsideKeys = new Set<string>();
    for (const r of outsideAssetKeys) { if (r.s3_key) outsideKeys.add(r.s3_key); if (r.verified_object_key) outsideKeys.add(r.verified_object_key); }
    for (const r of outsideTitleKeys) { if (r.poster_key) outsideKeys.add(r.poster_key); if (r.master_key) outsideKeys.add(r.master_key); }
    for (const entry of entries) {
      if (entry.blockers.length) continue;
      const candidates: DeletionObjectRef[] = [];
      const preservedKeys = new Set<string>([...outsideKeys, ...productionFilePaths]);
      for (const a of assets.filter((x) => x.title_id === entry.title.id)) {
        if (a.s3_key) candidates.push({ key: a.s3_key, bucket: a.storage_bucket });
        if (a.verified_object_key) candidates.push({ key: a.verified_object_key, bucket: a.storage_bucket });
        if (productionAssetIds.has(a.id)) {
          if (a.s3_key) preservedKeys.add(a.s3_key);
          if (a.verified_object_key) preservedKeys.add(a.verified_object_key);
        }
      }
      if (entry.title.posterKey) candidates.push({ key: entry.title.posterKey, bucket: null });
      if (entry.title.masterKey) candidates.push({ key: entry.title.masterKey, bucket: null });
      const classified = classifyDeletionObjects(candidates, preservedKeys);
      entry.exclusiveObjects = classified.exclusive;
      entry.sharedObjects = classified.shared;
    }
  }
  return entries;
}

export const previewArchivedTitleDeletion = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    await requireSuperAdmin(context.userId);
    const sql = await getSql();
    if (!(await hasTitleArchiveColumn(sql))) return { manifest: [], migrationApplied: false };
    const entries = await buildArchivedDeletionManifest(sql, null);
    return {
      migrationApplied: true,
      manifest: entries.map((e) => ({
        id: e.title.id,
        name: e.title.name,
        status: e.title.status,
        eligible: !e.blockers.length,
        blockers: e.blockers,
        assetCount: e.assetCount,
        assetBytes: e.assetBytes,
        exclusiveObjectCount: e.exclusiveObjects.length,
        sharedObjectCount: e.sharedObjects.length,
      })),
    };
  });

async function executeArchivedDeletion(sql: Sql, actorUserId: string, entry: ArchivedDeletionEntry) {
  const { title } = entry;
  await sql.transaction(async (tx) => {
    const locked = await tx<{ id: string }>`select id from bridge_titles where id = ${title.id} and archived_at is not null and status = ${title.status} and name = ${title.name} for update`;
    if (!locked.length) throw new Error("This title changed just now. Refresh and check it again before deleting.");
    const licences = await tx<{ n: number }>`select count(*)::int as n from bridge_title_licenses where title_id = ${title.id}`;
    if ((licences[0]?.n ?? 0) > 0) throw new Error("This title has licence records, so it cannot be permanently deleted. It stays archived.");
    const publications = await tx<{ n: number }>`select count(*)::int as n from bridge_loop_publications where bridge_title_id = ${title.id}`;
    if ((publications[0]?.n ?? 0) > 0) throw new Error("This title has a Loop publication record, so it cannot be permanently deleted. It stays archived.");
    await tx`select id from bridge_assets where title_id = ${title.id} for update`;
    const protectedAssets = await tx<{ n: number }>`
      select count(*)::int as n from bridge_assets
      where title_id = ${title.id} and (
        to_jsonb(bridge_assets)->>'legal_hold' = 'true'
        or to_jsonb(bridge_assets)->>'commercial_hold' = 'true'
        or to_jsonb(bridge_assets)->>'storage_policy' in ('NO_ARCHIVE', 'NO_DELETE', 'PRESERVATION')
        or to_jsonb(bridge_assets)->>'storage_business_state' = 'PRESERVATION'
      )`;
    if ((protectedAssets[0]?.n ?? 0) > 0) throw new Error("This title has a legal/commercial hold or protected storage policy, so it cannot be permanently deleted. It stays archived.");
    const deleted = await tx<{ id: string }>`delete from bridge_titles where id = ${title.id} and archived_at is not null returning id`;
    if (!deleted.length) throw new Error("This title changed just now. Refresh and check it again before deleting.");
    // Audit history is preserved and carries the storage manifest, so an
    // OCI failure after commit can still be retried from the audit record.
    await writeAudit(
      {
        actorUserId,
        action: "title.deleted_permanent",
        entityType: "bridge_title",
        entityId: title.id,
        metadata: {
          name: title.name,
          status: title.status,
          testTitle: isObviousTestTitle(title.name),
          assetCount: entry.assetCount,
          exclusiveObjects: entry.exclusiveObjects,
          sharedObjectsPreserved: entry.sharedObjects,
        },
      },
      tx,
    );
  });
  // DB committed first: an OCI failure can only orphan test objects
  // (manifest in audit), never break a surviving title. Shared objects
  // are never touched.
  let storageDeleted = 0;
  let storageAlreadyGone = 0;
  const storageFailed: string[] = [];
  // Re-check surviving references after the DB commit: if another bulk
  // item was skipped, objects it still references are shared now and
  // must be preserved, even though the manifest called them exclusive.
  let deletableObjects = entry.exclusiveObjects;
  let preservedAfterRecheck = 0;
  if (deletableObjects.length) {
    try {
      const keys = deletableObjects.map((r) => r.key);
      const survivingAssets = await sql<{ s3_key: string | null; verified_object_key: string | null }>`
        select s3_key, to_jsonb(bridge_assets)->>'verified_object_key' as verified_object_key
        from bridge_assets where s3_key = any(${keys}) or to_jsonb(bridge_assets)->>'verified_object_key' = any(${keys})`;
      const survivingTitles = await sql<{ poster_key: string | null; master_key: string | null }>`
        select poster_key, master_key from bridge_titles where poster_key = any(${keys}) or master_key = any(${keys})`;
      const survivingKeys = new Set<string>();
      for (const r of survivingAssets) { if (r.s3_key) survivingKeys.add(r.s3_key); if (r.verified_object_key) survivingKeys.add(r.verified_object_key); }
      for (const r of survivingTitles) { if (r.poster_key) survivingKeys.add(r.poster_key); if (r.master_key) survivingKeys.add(r.master_key); }
      const productionTable = await sql<{ exists: boolean }>`
        select exists (select 1 from information_schema.tables
          where table_schema = 'public' and table_name = 'bridge_production_assets') as exists`;
      if (productionTable[0]?.exists) {
        const survivingProduction = await sql<{ file_path: string | null }>`
          select distinct to_jsonb(bridge_production_assets)->>'file_path' as file_path
          from bridge_production_assets
          where to_jsonb(bridge_production_assets)->>'file_path' = any(${keys})`;
        for (const r of survivingProduction) if (r.file_path) survivingKeys.add(r.file_path);
      }
      const reclassified = classifyDeletionObjects(deletableObjects, survivingKeys);
      deletableObjects = reclassified.exclusive;
      preservedAfterRecheck = reclassified.shared.length;
    } catch {
      // Title already deleted and committed: never report it skipped.
      // Preserve every object; manifest in audit allows a safe retry.
      storageFailed.push(...deletableObjects.map((r) => r.key));
      deletableObjects = [];
    }
  }
  if (deletableObjects.length) {
    const { deleteObject } = await import("./oci-object-storage.server");
    for (const ref of deletableObjects) {
      try {
        const res = await deleteObject(ref.key, ref.bucket ?? undefined);
        if (res.deleted) storageDeleted += 1;
        else storageAlreadyGone += 1;
      } catch {
        storageFailed.push(ref.key);
      }
    }
  }
  try {
    await writeAudit({
      actorUserId,
      action: "title.deleted_permanent_storage",
      entityType: "bridge_title",
      entityId: title.id,
      metadata: { name: title.name, storageDeleted, storageAlreadyGone, storageFailed, sharedPreserved: entry.sharedObjects.length + preservedAfterRecheck },
    });
  } catch { /* manifest audit already recorded in the delete transaction */ }
  return { storageDeleted, storageAlreadyGone, storageFailed, sharedPreserved: entry.sharedObjects.length + preservedAfterRecheck };
}

/** Permanently delete an already-archived draft/test title record and its
 * exclusively-linked OCI objects. Type-the-name confirm, re-checked here.
 * Shared objects and audit history are preserved. */
export const deleteArchivedTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), confirm: z.literal(true), confirmName: z.string().min(1).max(200) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireSuperAdmin(context.userId);
    const sql = await getSql();
    if (!(await hasTitleArchiveColumn(sql))) throw new Error("Archive migration not applied yet");
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    if (!title.archivedAt) throw new Error("Delete the draft first, then permanently delete it from Archived titles.");
    if (data.confirmName.trim() !== title.name.trim()) throw new Error("Typed name does not match the title name. Nothing was deleted.");
    const [entry] = await buildArchivedDeletionManifest(sql, [data.titleId]);
    if (!entry) throw new Error("Not found");
    if (entry.blockers.length) throw new Error(`Cannot permanently delete: ${entry.blockers.join("; ")}. It stays archived.`);
    try {
      const storage = await executeArchivedDeletion(sql, actor.userId, entry);
      return { ok: true, name: title.name, ...storage };
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (/licence records|Loop publication record|changed just now/.test(message)) throw err;
      throw new Error("This title has linked records, so it cannot be permanently deleted. It stays archived and can be restored.");
    }
  });

/** Bulk permanent deletion of archived test titles from the reviewed
 * manifest. Server rebuilds the manifest and re-checks every title;
 * blocked titles are skipped with reasons, never force-deleted. */
export const deleteArchivedTitlesPermanently = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleIds: z.array(z.string().min(8)).min(1).max(100), confirm: z.literal(true), confirmPhrase: z.literal("DELETE") }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireSuperAdmin(context.userId);
    const sql = await getSql();
    if (!(await hasTitleArchiveColumn(sql))) throw new Error("Archive migration not applied yet");
    const entries = await buildArchivedDeletionManifest(sql, [...new Set(data.titleIds)]);
    const found = new Set(entries.map((e) => e.title.id));
    const deleted: string[] = [];
    const deletedIds: string[] = [];
    const skipped: Array<{ name: string; reason: string }> = [];
    for (const id of new Set(data.titleIds)) if (!found.has(id)) skipped.push({ name: id, reason: "not an archived title" });
    let storageDeleted = 0;
    let storageAlreadyGone = 0;
    let sharedPreserved = 0;
    const storageFailed: string[] = [];
    for (const entry of entries) {
      if (entry.blockers.length) {
        skipped.push({ name: entry.title.name, reason: entry.blockers.join("; ") });
        continue;
      }
      try {
        const storage = await executeArchivedDeletion(sql, actor.userId, entry);
        deleted.push(entry.title.name);
        deletedIds.push(entry.title.id);
        storageDeleted += storage.storageDeleted;
        storageAlreadyGone += storage.storageAlreadyGone;
        sharedPreserved += storage.sharedPreserved;
        storageFailed.push(...storage.storageFailed);
      } catch (err) {
        skipped.push({ name: entry.title.name, reason: err instanceof Error ? err.message : "linked records block deletion" });
      }
    }
    const remaining = deletedIds.length
      ? await sql<{ id: string }>`select id from bridge_titles where id = any(${deletedIds})`
      : [];
    return {
      deleted,
      skipped,
      storageDeleted,
      storageAlreadyGone,
      storageFailedCount: storageFailed.length,
      sharedPreserved,
      verifiedRemaining: remaining.length,
    };
  });
