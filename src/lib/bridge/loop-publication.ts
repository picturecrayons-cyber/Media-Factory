import { randomUUID } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { loopStageType } from "@/lib/bridge/loop-lanes";
import { assertPermission } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { assertPublicationCanExtend, findCoveringRightsGrant, findCoveringRightsGrants, type BridgeRightsGrant } from "./rights-coverage";
import { loopLicenseReviewBlockers, titleLegalEvidenceBlockers } from "./workflow-policy";

export type DistributionAuthorizationStatus =
  | "DRAFT"
  | "PENDING_APPROVAL"
  | "AUTHORIZED"
  | "PREPARING"
  | "DELIVERED"
  | "LIVE"
  | "SUSPENDED"
  | "EXPIRED"
  | "REVOKED"
  | "FAILED";

export type ExploitationModel = "SVOD" | "TVOD" | "AVOD" | "FREE" | "PROMOTIONAL";

export type CommercialTermsSummary = {
  rightsOwnerSharePct?: number;
  distributorSharePct?: number;
  feePaise?: number;
  notes?: string;
};

export type PublicationRow = {
  bridge_title_id: string;
  loop_title_id: string;
  authorization_status: string;
  territories: string[];
  languages: string[];
  exploitation_models: string[];
  window_start: string | Date | null;
  window_end: string | Date | null;
  approved_at: string | Date | null;
  revoked_at: string | Date | null;
  metadata: Record<string, unknown> | null;
  loop_status: string;
  listed: boolean;
  published: boolean;
  playback_path: string | null;
};

const publishInput = z.object({
  bridgeTitleId: z.string().min(1),
  destination: z.literal("CRAYONS_LOOP").default("CRAYONS_LOOP"),
  territories: z.array(z.string().min(2).max(32)).min(1).max(50),
  languages: z.array(z.string().min(2).max(40)).min(1).max(20),
  exploitationModels: z
    .array(z.enum(["SVOD", "TVOD", "AVOD", "FREE", "PROMOTIONAL"]))
    .min(1)
    .max(5),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
  accessTier: z.enum(["FREE", "SVOD", "TVOD"]),
  commercialTerms: z
    .object({
      rightsOwnerSharePct: z.number().min(0).max(100).optional(),
      distributorSharePct: z.number().min(0).max(100).optional(),
      feePaise: z.number().nonnegative().optional(),
      notes: z.string().max(500).optional(),
    })
    .optional(),
}).superRefine((value, ctx) => {
  if (value.territories.length !== 1 || value.territories[0] !== "WORLDWIDE")
    ctx.addIssue({ code: "custom", message: "Crayons Loop publication requires WORLDWIDE territory." });
  if (value.languages.length !== 1)
    ctx.addIssue({ code: "custom", message: "A publication must target exactly one verified master language." });
  if (value.exploitationModels.length !== 1 || value.exploitationModels[0] !== "TVOD" || value.accessTier !== "TVOD")
    ctx.addIssue({ code: "custom", message: "Crayons Loop publication currently requires the TVOD offering and access tier." });
  if (new Date(value.windowEnd) <= new Date(value.windowStart))
    ctx.addIssue({ code: "custom", message: "Publication window end must be after its start." });
  if (value.commercialTerms &&
      (value.commercialTerms.rightsOwnerSharePct === undefined ||
       value.commercialTerms.distributorSharePct === undefined ||
       value.commercialTerms.rightsOwnerSharePct + value.commercialTerms.distributorSharePct !== 100))
    ctx.addIssue({ code: "custom", message: "Publication commercial shares must be complete and total 100%." });
});

function iso(v: string | Date | null) {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

/** Pre-flight verification checking rights, assets, QC and operator authority */
export async function verifyDistributionPreflight(
  sql: Sql,
  titleId: string,
  rightsRequest?: {
    destination: "CRAYONS_LOOP";
    territories: string[];
    languages: string[];
    exploitationModels: string[];
    windowStart?: string | null;
    windowEnd?: string | null;
  },
) {
  const titles = await sql<{
    id: string;
    slug: string;
    name: string;
    status: string;
    language: string;
    master_language: string | null;
    master_key: string | null;
    poster_key: string | null;
    synopsis: string;
    year: number | null;
    runtime_minutes: number | null;
    content_type: string | null;
  }>`
    select id, slug, name, status, language, master_language, master_key, poster_key, synopsis, year, runtime_minutes, content_type
    from bridge_titles
    where id = ${titleId}
    limit 1
  `;
  const title = titles[0];
  if (!title) {
    return { eligible: false, reasons: ["Title record does not exist in Crayons Bridge."] };
  }

  const reasons: string[] = [];
  if (!rightsRequest || !rightsRequest.windowStart || !rightsRequest.windowEnd ||
      rightsRequest.territories.length!==1 || rightsRequest.territories[0]!=="WORLDWIDE" ||
      rightsRequest.exploitationModels.length!==1 || rightsRequest.exploitationModels[0]!=="TVOD")
    reasons.push("Loop requires WORLDWIDE TVOD with explicit start and end dates.");


  // 1. QC & Master verification
  if (!title.master_key) {
    reasons.push("Technical QC master video asset is missing.");
  }

  // 2. Rights readiness verification
  const validRightsStatuses = [
    "LICENSING_READY",
    "LIVE_FOR_BUYERS",
    "IN_NEGOTIATION",
    "LICENSED",
    "DELIVERED",
  ];
  if (!validRightsStatuses.includes(title.status)) {
    reasons.push(
      `Underlying rights clearance and lifecycle status (${title.status}) is not distribution-ready. Must reach at least LICENSING_READY.`,
    );
  }

  let rightsGrantId: string | null = null;
  let commercialTerms: CommercialTermsSummary | undefined;
  if (!rightsRequest) reasons.push("Publication rights dimensions are required for distribution preflight.");
  if (rightsRequest) {
    const requestedStart = new Date(rightsRequest.windowStart ?? "");
    const requestedEnd = new Date(rightsRequest.windowEnd ?? "");
    if (!rightsRequest.windowStart || !rightsRequest.windowEnd || !Number.isFinite(requestedStart.getTime()) || !Number.isFinite(requestedEnd.getTime()) || requestedEnd <= requestedStart) reasons.push("A valid, non-null publication start and end window is required.");
    if (!title.master_language || rightsRequest.languages.length !== 1 || rightsRequest.languages[0]?.trim().toUpperCase() !== title.master_language.trim().toUpperCase()) reasons.push("Publication language must exactly match the recorded master language; title catalogue language is not a substitute.");
    const masterVersions = await sql<{ language: string | null; processing_state: string }>`select language, processing_state from bridge_asset_versions where title_id = ${titleId} and asset_group = 'VIDEO' and s3_key = ${title.master_key} order by version desc limit 1`;
    const masterVersion = masterVersions[0];
    if (!masterVersion || masterVersion.processing_state !== "PASSED" || !title.master_language || masterVersion.language?.trim().toUpperCase() !== title.master_language.trim().toUpperCase()) reasons.push("A PASSED video master version with a language matching the title's recorded master language is required.");
    const grants = await sql<BridgeRightsGrant & { grant_type: string; evidence: Array<{ agreementReference?: string; ownershipReference?: string; commercialTerms?: CommercialTermsSummary; sublicensing?: "ALLOWED" | "PROHIBITED" | "NEGOTIABLE"; promotionalRights?: "INCLUDED" | "LIMITED" | "EXCLUDED" }> }>`select id, grant_type, status, territories, languages, media, window_start, window_end, exclusivity, evidence from bridge_rights_grants where title_id = ${titleId} and grant_type = 'DISTRIBUTION' and status = 'VALID' order by created_at desc`;
    const coveringGrants = findCoveringRightsGrants(grants, rightsRequest);
    if (coveringGrants.length !== 1) reasons.push(coveringGrants.length > 1 ? "Multiple valid grants cover this request; select and reconcile one exact grant before publication." : "No single active VALID distribution grant covers the requested Loop destination, territory, language, exploitation model, and complete window.");
    else {
      const grant = coveringGrants[0]!;
      rightsGrantId = grant.id;
      const grantBlockers = loopLicenseReviewBlockers(grant);
      if (grantBlockers.length) reasons.push(...grantBlockers.map((item) => "Selected grant " + grant.id + ": " + item));
      const evidence = Array.isArray(grant.evidence) ? grant.evidence.find((item) => (item.agreementReference?.trim().length ?? 0) >= 8 && (item.ownershipReference?.trim().length ?? 0) >= 8 && Number.isInteger(item.commercialTerms?.rightsOwnerSharePct) && Number.isInteger(item.commercialTerms?.distributorSharePct) && (item.commercialTerms?.rightsOwnerSharePct ?? -1) >= 0 && (item.commercialTerms?.distributorSharePct ?? -1) >= 0 && (item.commercialTerms?.rightsOwnerSharePct ?? -1) + (item.commercialTerms?.distributorSharePct ?? -1) === 100) : undefined;
      commercialTerms = evidence?.commercialTerms;
      if (!evidence) reasons.push("Selected grant must contain non-empty agreement and ownership references and a complete 100% revenue split.");
    }
  }
  if (rightsGrantId) {
    const legalRows = await sql<{ legal_ok: boolean }>`select exists (select 1 from bridge_legal_cases l join bridge_profiles reviewer on reviewer.user_id = l.reviewed_by where l.title_id = ${titleId} and l.status = 'APPROVED' and l.reviewed_by is not null and l.reviewed_at is not null and reviewer.internal_role = 'super_admin' and exists (select 1 from jsonb_array_elements(l.evidence) item where item->>'grantId' = ${rightsGrantId} and jsonb_typeof(item->'acceptedEvidenceIds') = 'array' and jsonb_array_length(item->'acceptedEvidenceIds') >= 2)) as legal_ok`;
    if (!legalRows[0]?.legal_ok) reasons.push("Recorded Super Admin legal approval must reference this exact rights grant.");
    const documents = await sql<{ id: string; evidence_type: string; upload_status: string; review_status: string }>`select id, evidence_type, upload_status, review_status from bridge_title_legal_evidence where title_id = ${titleId} and rights_grant_id = ${rightsGrantId} order by created_at`;
    const documentBlockers = titleLegalEvidenceBlockers(documents);
    if (documentBlockers.length) reasons.push(...documentBlockers);
  }
  const reviews = await sql<{ qc_ok: boolean }>`select exists(select 1 from bridge_qc_cases q where q.title_id=${titleId} and q.status='PASSED' and q.reviewer_findings->0->>'masterKey'=${title.master_key} and q.reviewer_findings->0->>'posterKey'=${title.poster_key}) as qc_ok`;
  if (!reviews[0]?.qc_ok) reasons.push("Recorded QC approval for the current assets is required.");
  // Publication is blocked until every explicit consumer-release certification is recorded.
  const gateRows = await sql<{
    ott_preparation_status: string | null;
    packaging_status: string | null;
    curation_status: string | null;
    delivery_status: string | null;
  }>`
    select ott_preparation_status, packaging_status, curation_status, delivery_status
    from bridge_title_gate_certifications
    where title_id = ${titleId}
    limit 1
  `;
  const gates = gateRows[0];
  if (gates?.ott_preparation_status !== "READY")
    reasons.push("OTT preparation must be certified READY.");
  if (gates?.packaging_status !== "COMPLETE")
    reasons.push("Consumer packaging must be certified COMPLETE.");
  if (gates?.curation_status !== "APPROVED")
    reasons.push("Editorial curation must be APPROVED.");
  if (gates?.delivery_status !== "READY")
    reasons.push("Final delivery must be certified READY.");

  if (!commercialTerms) reasons.push("Approved license revenue shares are required.");
  // 3. Required presentation assets
  if (!title.poster_key) {
    reasons.push("Consumer catalog poster asset is required for destination display.");
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    title,
    rightsGrantId,
    commercialTerms,
  };
}

export const listLoopPublicationReadiness = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.read_catalog");
    const sql = await getSql();

    // Auto-reevaluate any expired distribution windows
    await sql`
      update bridge_loop_publications
      set authorization_status = 'expired', updated_at = now()
      where window_end is not null and window_end < now() and authorization_status in ('authorized', 'live')
    `.catch(() => {});

    await sql`
      update loop_titles
      set status = 'expired', published = false, listed = false, updated_at = now()
      where bridge_title_id in (
        select bridge_title_id from bridge_loop_publications where authorization_status = 'expired'
      ) and published = true
    `.catch(() => {});

    const rows = await sql<{
      id: string;
      slug: string;
      name: string;
      status: string;
      language: string;
      master_language: string | null;
      master_key: string | null;
      poster_key: string | null;
      synopsis: string;
      year: number | null;
      runtime_minutes: number | null;
      loop_title_id: string | null;
      authorization_status: string | null;
      approved_at: string | Date | null;
      revoked_at: string | Date | null;
      publication_metadata: Record<string, unknown> | null;
      loop_access_tier: string | null;
      window_start: string | Date | null;
      window_end: string | Date | null;
      territories: string[] | null;
      languages: string[] | null;
      exploitation_models: string[] | null;
      loop_status: string | null;
      listed: boolean | null;
      published: boolean | null;
      playback_path: string | null;
      qc_approved: boolean;
      legal_grant_ids: string[] | null;
      legal_documents_ok: boolean;
      ott_preparation_status: string | null;
      packaging_status: string | null;
      curation_status: string | null;
      delivery_status: string | null;
    }>`
      select b.id, b.slug, b.name, b.status, b.language, b.master_language, b.master_key, b.poster_key,
             b.synopsis, b.year, b.runtime_minutes,
             p.loop_title_id, p.authorization_status, p.approved_at, p.revoked_at, p.metadata as publication_metadata, p.window_start, p.window_end,
             p.territories, p.languages, p.exploitation_models,
             l.status as loop_status, l.listed, l.published, l.playback_path, l.access_tier as loop_access_tier,
             exists(
               select 1 from bridge_qc_cases q
               where q.title_id=b.id and q.status='PASSED'
                 and q.reviewer_findings->0->>'masterKey'=b.master_key
                 and q.reviewer_findings->0->>'posterKey'=b.poster_key
             ) as qc_approved,
             coalesce((
               select jsonb_agg(item->>'grantId')
               from bridge_legal_cases lc
               join bridge_profiles reviewer on reviewer.user_id=lc.reviewed_by
               cross join lateral jsonb_array_elements(lc.evidence) item
               where lc.title_id=b.id and lc.status='APPROVED'
                 and lc.reviewed_at is not null and reviewer.internal_role='super_admin'
                 and jsonb_typeof(item->'acceptedEvidenceIds')='array'
                 and jsonb_array_length(item->'acceptedEvidenceIds') >= 2
             ), '[]'::jsonb) as legal_grant_ids,
             (
               exists(select 1 from bridge_title_legal_evidence e where e.title_id=b.id
                 and e.rights_grant_id::text=p.metadata->>'rightsGrantId'
                 and e.evidence_type in ('DISTRIBUTION_AGREEMENT','RIGHTS_AGREEMENT')
                 and e.upload_status='VERIFIED' and e.review_status='ACCEPTED')
               and exists(select 1 from bridge_title_legal_evidence e where e.title_id=b.id
                 and e.rights_grant_id::text=p.metadata->>'rightsGrantId'
                 and e.evidence_type in ('CHAIN_OF_TITLE','AUTHORIZATION_LETTER')
                 and e.upload_status='VERIFIED' and e.review_status='ACCEPTED')
             ) as legal_documents_ok,
             g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status
      from bridge_titles b
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      left join bridge_title_gate_certifications g on g.title_id = b.id
      order by b.updated_at desc
      limit 200
    `;

    const grants = await sql<BridgeRightsGrant & { title_id: string }>`
      select id, title_id, grant_type, status, territories, languages, media, window_start, window_end, exclusivity, evidence
      from bridge_rights_grants where status = 'VALID'
    `;

    return {
      titles: rows.map((r) => {
        const linkedGrantId = typeof r.publication_metadata?.rightsGrantId === "string" ? r.publication_metadata.rightsGrantId : null;
        const coveringGrant = r.loop_title_id && linkedGrantId
          ? findCoveringRightsGrant(
              grants.filter((grant) => grant.title_id === r.id && grant.id === linkedGrantId),
              {
                destination: "CRAYONS_LOOP",
                territories: r.territories || [],
                languages: r.languages || [],
                exploitationModels: r.exploitation_models || [],
                windowStart: iso(r.window_start),
                windowEnd: iso(r.window_end),
              },
            )
          : null;
        const legalGrantIds = Array.isArray(r.legal_grant_ids) ? r.legal_grant_ids : [];
        const legalApproved = Boolean(coveringGrant && legalGrantIds.includes(coveringGrant.id));
        const grantBlockers = coveringGrant ? loopLicenseReviewBlockers(coveringGrant as Parameters<typeof loopLicenseReviewBlockers>[0]) : ["No exact linked grant"];
        const publicationActive = r.authorization_status === "authorized" && Boolean(r.approved_at) && !r.revoked_at &&
          Boolean(r.window_start && r.window_end) &&
          new Date(r.window_start ?? "").getTime() <= Date.now() &&
          new Date(r.window_end ?? "").getTime() > Date.now();
        const languageMatches = Boolean(r.master_language && r.languages?.length === 1 &&
          r.languages[0]?.trim().toUpperCase() === r.master_language.trim().toUpperCase() &&
          r.language.trim().toUpperCase() === r.master_language.trim().toUpperCase() &&
          r.loop_access_tier === r.exploitation_models?.[0]);
        const gatesReady =
          r.ott_preparation_status === "READY" &&
          r.packaging_status === "COMPLETE" &&
          r.curation_status === "APPROVED" &&
          r.delivery_status === "READY";
        const isReady =
          Boolean(coveringGrant) && grantBlockers.length === 0 &&
          legalApproved && r.legal_documents_ok && publicationActive &&
          languageMatches && r.loop_status === "approved" && r.listed === true && r.published === true &&
          Boolean(r.qc_approved) && gatesReady &&
          ["LICENSING_READY","LIVE_FOR_BUYERS","IN_NEGOTIATION","LICENSED","DELIVERED"].includes(r.status) &&
          Boolean(r.master_key) && Boolean(r.poster_key);

        const blockers: string[] = [];
        if (!coveringGrant) blockers.push("The publication must link one exact, unique, active rights grant");
        if (grantBlockers.length) blockers.push(...grantBlockers);
        if (!r.qc_approved) blockers.push("QC approval for the current master and artwork is required");
        if (!legalApproved) blockers.push("Super Admin legal approval must reference the exact linked grant");
        if (!r.legal_documents_ok) blockers.push("Verified and Legal-accepted agreement plus chain-of-title evidence are required");
        if (!publicationActive) blockers.push("Publication must be approved, unrevoked and inside its explicit active window");
        if (!languageMatches) blockers.push("Publication language, master language and Loop access tier must match the licensed version");
        if (r.loop_status !== "approved" || r.listed !== true || r.published !== true) blockers.push("Loop title must be approved, listed and published");
        if (r.ott_preparation_status !== "READY") blockers.push("OTT preparation is not certified READY");
        if (r.packaging_status !== "COMPLETE") blockers.push("Consumer packaging is not certified COMPLETE");
        if (r.curation_status !== "APPROVED") blockers.push("Editorial curation is not APPROVED");
        if (r.delivery_status !== "READY") blockers.push("Final delivery is not certified READY");
        if (!["LICENSING_READY","LIVE_FOR_BUYERS","IN_NEGOTIATION","LICENSED","DELIVERED"].includes(r.status))
          blockers.push("Rights lifecycle status is not cleared for distribution");
        if (!r.master_key) blockers.push("QC master video is missing");
        if (!r.poster_key) blockers.push("Artwork/poster is missing");

        return {
          id: r.id, slug: r.slug, name: r.name, bridgeStatus: r.status, language: r.language,
          hasMaster: Boolean(r.master_key), hasPoster: Boolean(r.poster_key), ready: isReady, blockers,
          publication: r.loop_title_id ? {
            destination: "CRAYONS_LOOP" as const, loopTitleId: r.loop_title_id,
            authorizationStatus: (r.authorization_status?.toUpperCase() || "PENDING") as DistributionAuthorizationStatus,
            territories: r.territories || [], languages: r.languages || [],
            exploitationModels: r.exploitation_models || [],
            windowStart: iso(r.window_start), windowEnd: iso(r.window_end),
            loopStatus: r.loop_status, listed: Boolean(r.listed), published: Boolean(r.published),
            playbackPath: r.playback_path,
          } : null,
        };
      }),
    };
  });

export const authorizeLoopPublication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(publishInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");

    if (
      data.windowStart &&
      data.windowEnd &&
      new Date(data.windowEnd) <= new Date(data.windowStart)
    ) {
      throw new Error("Distribution window end date must be strictly after window start date.");
    }

    if (!data.exploitationModels.includes(data.accessTier)) {
      throw new Error("Consumer access tier must be covered by the requested exploitation models.");
    }
    return (await getSql()).transaction(async (sql) => {
      await sql`select id from bridge_titles where id=${data.bridgeTitleId} for update`;
      const preflight = await verifyDistributionPreflight(sql, data.bridgeTitleId, {
        destination: data.destination,
        territories: data.territories,
        languages: data.languages,
        exploitationModels: data.exploitationModels,
        windowStart: data.windowStart,
        windowEnd: data.windowEnd,
      });
      if (!preflight.eligible || !preflight.title) {
        throw new Error(`Distribution Authorization Blocked: ${preflight.reasons.join(" · ")}`);
      }

      const title = preflight.title;
      if (data.commercialTerms && (data.commercialTerms.rightsOwnerSharePct !== preflight.commercialTerms?.rightsOwnerSharePct || data.commercialTerms.distributorSharePct !== preflight.commercialTerms?.distributorSharePct)) throw new Error("Publication commercial terms must exactly match the selected approved grant.");
      const existing = await sql<{
        id: string;
      }>`select id from loop_titles where bridge_title_id = ${title.id} limit 1`;
      const loopTitleId = existing[0]?.id ?? randomUUID();

      // 1. Synchronize master publication record in Crayons Loop
      await sql`
      insert into loop_titles (
        id, bridge_title_id, slug, title, synopsis, content_type, language, year,
        duration_minutes, poster_path, playback_path, metadata, status, listed,
        published, featured, access_tier, updated_at
      ) values (
        ${loopTitleId}, ${title.id}, ${title.slug}, ${title.name}, ${title.synopsis}, ${loopStageType(title.content_type)},
        ${title.language}, ${title.year}, ${title.runtime_minutes}, ${title.poster_key}, ${title.master_key},
        ${JSON.stringify({
          source: "crayons-bridge-master-distribution",
          lane: loopStageType(title.content_type),
          rightsGrantId: preflight.rightsGrantId,
          authorizedBy: actor.userId,
          commercialTerms: preflight.commercialTerms || null,
        })}::jsonb,
        ${"approved"}, true, true, false,
        ${data.accessTier}, now()
      )
      on conflict (bridge_title_id) do update set
        slug = excluded.slug, title = excluded.title, synopsis = excluded.synopsis,
        content_type = excluded.content_type,
        language = excluded.language, year = excluded.year, duration_minutes = excluded.duration_minutes,
        poster_path = excluded.poster_path, playback_path = excluded.playback_path,
        status = 'approved', listed = true, published = true, access_tier = excluded.access_tier,
        metadata = excluded.metadata, updated_at = now()
    `;

      // 2. Authorize distribution record in Bridge control plane
      await sql`
      insert into bridge_loop_publications (
        id, bridge_title_id, loop_title_id, authorization_status, territories, languages,
        exploitation_models, window_start, window_end, approved_by, approved_at, metadata, updated_at
      ) values (
        ${randomUUID()}, ${title.id}, ${loopTitleId}, ${"authorized"}, ${data.territories}, ${data.languages},
        ${data.exploitationModels}, ${data.windowStart ?? null}, ${data.windowEnd ?? null},
        ${actor.userId}, now(),
        ${JSON.stringify({
          destination: "CRAYONS_LOOP",
          commercialTerms: preflight.commercialTerms || null,
          authorizedOperator: actor.userId,
          rightsGrantId: preflight.rightsGrantId,
          grantBinding: "EXACT_APPROVED_GRANT",
        })}::jsonb,
        now()
      )
      on conflict (bridge_title_id) do update set
        loop_title_id = excluded.loop_title_id, authorization_status = 'authorized',
        territories = excluded.territories, languages = excluded.languages,
        exploitation_models = excluded.exploitation_models, window_start = excluded.window_start,
        window_end = excluded.window_end, approved_by = excluded.approved_by, approved_at = now(),
        revoked_at = null, metadata = excluded.metadata, updated_at = now()
    `;

      // 3. Write immutable audit log
      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "distribution.authorize_loop",
          entityType: "bridge_title",
          entityId: title.id,
          metadata: {
            destination: "CRAYONS_LOOP",
            loopTitleId,
            rightsGrantId: preflight.rightsGrantId,
            territories: data.territories,
            languages: data.languages,
            exploitationModels: data.exploitationModels,
            windowStart: data.windowStart,
            windowEnd: data.windowEnd,
            commercialTerms: preflight.commercialTerms,
          },
        },
        sql,
      );

      return { ok: true, loopTitleId, status: "AUTHORIZED" as const };
    });
  });

export const suspendLoopPublication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ bridgeTitleId: z.string().min(1), reason: z.string().optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.revoke");
    return (await getSql()).transaction(async (sql) => {
      const pubs = await sql<{ loop_title_id: string }>`
      select loop_title_id from bridge_loop_publications where bridge_title_id = ${data.bridgeTitleId} limit 1
    `;
      if (!pubs[0]) throw new Error("Distribution record not found");

      await sql`
      update bridge_loop_publications
      set authorization_status = 'suspended', updated_at = now()
      where bridge_title_id = ${data.bridgeTitleId}
    `;

      await sql`
      update loop_titles
      set status = 'suspended', listed = false, published = false, updated_at = now()
      where id = ${pubs[0].loop_title_id}
    `;

      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "distribution.suspend_loop",
          entityType: "bridge_title",
          entityId: data.bridgeTitleId,
          metadata: { reason: data.reason || "Operational suspension" },
        },
        sql,
      );

      return { ok: true, status: "SUSPENDED" as const };
    });
  });

export const revokeLoopPublication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ bridgeTitleId: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.revoke");
    return (await getSql()).transaction(async (sql) => {
      const pubs = await sql<{ loop_title_id: string }>`
      select loop_title_id from bridge_loop_publications where bridge_title_id = ${data.bridgeTitleId} limit 1
    `;
      if (!pubs[0]) throw new Error("Distribution record not found");

      await sql`
      update bridge_loop_publications
      set authorization_status = 'revoked', revoked_at = now(), updated_at = now()
      where bridge_title_id = ${data.bridgeTitleId}
    `;

      await sql`
      update loop_titles
      set status = 'revoked', listed = false, published = false, updated_at = now()
      where id = ${pubs[0].loop_title_id}
    `;

      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "distribution.revoke_loop",
          entityType: "bridge_title",
          entityId: data.bridgeTitleId,
        },
        sql,
      );

      return { ok: true, status: "REVOKED" as const };
    });
  });

export const extendDistributionWindow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      bridgeTitleId: z.string().min(1),
      newWindowEnd: z.string().datetime(),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");
    return (await getSql()).transaction(async (sql) => {
      const pubs = await sql<{
        loop_title_id: string;
        window_start: string | Date | null;
        authorization_status: string;
        revoked_at: string | Date | null;
        territories: string[];
        languages: string[];
        exploitation_models: string[];
      }>`
      select loop_title_id, window_start, authorization_status, revoked_at,
             territories, languages, exploitation_models
      from bridge_loop_publications where bridge_title_id = ${data.bridgeTitleId} limit 1
    `;
      const publication = pubs[0];
      if (!publication) throw new Error("Distribution record not found");
      assertPublicationCanExtend(publication.authorization_status, publication.revoked_at);

      const preflight = await verifyDistributionPreflight(sql, data.bridgeTitleId, {
        destination: "CRAYONS_LOOP",
        territories: publication.territories,
        languages: publication.languages,
        exploitationModels: publication.exploitation_models,
        windowStart: iso(publication.window_start),
        windowEnd: data.newWindowEnd,
      });
      if (!preflight.eligible) {
        throw new Error(`Distribution Extension Blocked: ${preflight.reasons.join(" · ")}`);
      }

      // Extending a window never restores revoked/suspended visibility or status.
      const updated = await sql<{ id: string }>`
      update bridge_loop_publications
      set window_end = ${data.newWindowEnd},
          metadata = metadata || ${JSON.stringify({ rightsGrantId: preflight.rightsGrantId })}::jsonb,
          updated_at = now()
      where bridge_title_id = ${data.bridgeTitleId}
        and authorization_status in ('authorized', 'live')
        and revoked_at is null
      returning id
    `;
      if (!updated[0])
        throw new Error("Publication is no longer active; refresh before extending.");

      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "distribution.extend_window",
          entityType: "bridge_title",
          entityId: data.bridgeTitleId,
          metadata: { newWindowEnd: data.newWindowEnd, rightsGrantId: preflight.rightsGrantId },
        },
        sql,
      );

      return { ok: true, status: "EXTENDED" as const };
    });
  });

export const getLoopPublication = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ bridgeTitleId: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.read_catalog");
    const sql = await getSql();

    const rows = await sql<PublicationRow>`
      select p.*, l.status as loop_status, l.listed, l.published, l.playback_path
      from bridge_loop_publications p
      join loop_titles l on l.id = p.loop_title_id
      where p.bridge_title_id = ${data.bridgeTitleId}
      limit 1
    `;
    const r = rows[0];
    if (!r) return { publication: null };

    return {
      publication: {
        destination: "CRAYONS_LOOP" as const,
        bridgeTitleId: r.bridge_title_id,
        loopTitleId: r.loop_title_id,
        authorizationStatus: r.authorization_status,
        territories: r.territories,
        languages: r.languages,
        exploitationModels: r.exploitation_models,
        windowStart: iso(r.window_start),
        windowEnd: iso(r.window_end),
        approvedAt: iso(r.approved_at),
        revokedAt: iso(r.revoked_at),
        commercialTerms: (r.metadata?.commercialTerms as CommercialTermsSummary) || null,
        loopStatus: r.loop_status,
        listed: r.listed,
        published: r.published,
        playbackPath: r.playback_path,
      },
    };
  });
