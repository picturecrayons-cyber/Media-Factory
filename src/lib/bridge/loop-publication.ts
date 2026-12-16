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
import { assertPublicationCanExtend, findCoveringRightsGrant, type BridgeRightsGrant } from "./rights-coverage";
import { evaluateLoopPublicationReadiness } from "./loop-publication-readiness";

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
  exploitationModel?: string;
  agreementVersion?: string;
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
  windowStart: z.string().datetime().nullable().optional(),
  windowEnd: z.string().datetime().nullable().optional(),
  accessTier: z.enum(["FREE", "SVOD", "TVOD"]),
  commercialTerms: z
    .object({
      rightsOwnerSharePct: z.number().min(0).max(100).optional(),
      distributorSharePct: z.number().min(0).max(100).optional(),
      feePaise: z.number().nonnegative().optional(),
      notes: z.string().max(500).optional(),
    })
    .optional(),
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
    master_key: string | null;
    poster_key: string | null;
    synopsis: string;
    year: number | null;
    runtime_minutes: number | null;
    content_type: string | null;
  }>`
    select id, slug, name, status, language, master_key, poster_key, synopsis, year, runtime_minutes, content_type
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
  if (!rightsRequest)
    reasons.push("Publication rights dimensions are required for distribution preflight.");
  if (rightsRequest) {
    const grants = await sql<BridgeRightsGrant>`
      select id, status, territories, languages, media, window_start, window_end, exclusivity
      from bridge_rights_grants
      where title_id = ${titleId}
        and status = 'VALID'
      order by created_at desc
    `;

    const coveringGrant = findCoveringRightsGrant(grants, rightsRequest);
    rightsGrantId = coveringGrant?.id ?? null;
    if (!coveringGrant) {
      reasons.push(
        "No active Bridge rights grant covers the requested Loop destination, territory, language, exploitation model, and window.",
      );
    }
  }

  const reviews = await sql<{ qc_ok: boolean; legal_ok: boolean }>`
    select exists(select 1 from bridge_qc_cases q where q.title_id=${titleId} and q.status='PASSED'
      and q.reviewer_findings->0->>'masterKey'=${title.master_key}
      and q.reviewer_findings->0->>'posterKey'=${title.poster_key}) as qc_ok,
    exists(select 1 from bridge_legal_cases l where l.title_id=${titleId} and l.status='APPROVED'
      and l.evidence->0->>'grantId'=${rightsGrantId}) as legal_ok
  `;
  if (!reviews[0]?.qc_ok) reasons.push("Recorded QC approval for the current assets is required.");
  if (!reviews[0]?.legal_ok) reasons.push("Recorded legal approval for this license is required.");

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

  const licenses = rightsGrantId
    ? await sql<{ evidence: Array<{ commercialTerms?: CommercialTermsSummary }> }>`
    select evidence from bridge_rights_grants where id=${rightsGrantId}
  `
    : [];
  const commercialTerms = licenses[0]?.evidence?.[0]?.commercialTerms;
  if (
    !commercialTerms ||
    commercialTerms.rightsOwnerSharePct !== 80 ||
    commercialTerms.distributorSharePct !== 20 ||
    commercialTerms.exploitationModel !== "TVOD" ||
    commercialTerms.agreementVersion !== "jananam-digital-nonexclusive-tvod-80-20-v1"
  )
    reasons.push("Approved Jananam TVOD licence must allocate 80% to the rights holder and 20% to Crayons Loop.");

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

export const runLoopPublicationPreflight = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ bridgeTitleId: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");
    const sql = await getSql();

    const titleRows = await sql<{ id: string; language: string; name: string }>`
      select id, language, name from bridge_titles where id = ${data.bridgeTitleId} limit 1
    `;
    const title = titleRows[0];
    if (!title) return { eligible: false, reasons: ["Bridge title record does not exist."], request: null };

    const grants = await sql<BridgeRightsGrant>`
      select id, status, territories, languages, media, window_start, window_end, exclusivity
      from bridge_rights_grants
      where title_id = ${data.bridgeTitleId} and status = 'VALID'
        and window_start is not null and window_end is not null
      order by created_at desc
    `;

    let request: {
      destination: "CRAYONS_LOOP";
      territories: string[];
      languages: string[];
      exploitationModels: string[];
      windowStart: string;
      windowEnd: string;
    } | null = null;

    for (const grant of grants) {
      const candidate = {
        destination: "CRAYONS_LOOP" as const,
        territories: ["WORLDWIDE"],
        languages: [title.language],
        exploitationModels: ["TVOD"],
        windowStart: iso(grant.window_start)!,
        windowEnd: iso(grant.window_end)!,
      };
      if (findCoveringRightsGrant([grant], candidate)) {
        request = candidate;
        break;
      }
    }

    if (!request) {
      return {
        eligible: false,
        reasons: ["No current VALID Bridge grant covers WORLDWIDE TVOD in the title's original language with an explicit active window."],
        title,
        request: null,
      };
    }

    const result = await verifyDistributionPreflight(sql, data.bridgeTitleId, request);
    return { ...result, request };
  });

export const listLoopPublicationReadiness = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.read_catalog");
    const sql = await getSql();

    const rows = await sql<{
      id: string;
      slug: string;
      name: string;
      status: string;
      language: string;
      master_key: string | null;
      poster_key: string | null;
      synopsis: string;
      year: number | null;
      runtime_minutes: number | null;
      content_type: string | null;
      loop_title_id: string | null;
      authorization_status: string | null;
      window_start: string | Date | null;
      window_end: string | Date | null;
      territories: string[] | null;
      languages: string[] | null;
      exploitation_models: string[] | null;
      loop_bridge_title_id: string | null;
      loop_title_name: string | null;
      loop_status: string | null;
      listed: boolean | null;
      published: boolean | null;
      playback_path: string | null;
      qc_approved: boolean;
      legal_grant_ids: string[] | null;
      ott_preparation_status: string | null;
      packaging_status: string | null;
      curation_status: string | null;
      delivery_status: string | null;
      active_title_license_id: string | null;
      license_rights_grant_id: string | null;
      license_effective_at: string | Date | null;
      license_expires_at: string | Date | null;
      license_agreement_version: string | null;
      license_rights_owner_share_percent: number | string | null;
      license_distributor_share_percent: number | string | null;
    }>`
      select b.id, b.slug, b.name, b.status, b.language, b.master_key, b.poster_key,
             b.synopsis, b.year, b.runtime_minutes, b.content_type,
             p.loop_title_id, p.authorization_status, p.window_start, p.window_end,
             p.territories, p.languages, p.exploitation_models,
             l.bridge_title_id as loop_bridge_title_id, l.title as loop_title_name,
             l.status as loop_status, l.listed, l.published, l.playback_path,
             coalesce((
               select jsonb_agg(distinct evidence_item->>'grantId')
               from bridge_legal_cases lc
               cross join lateral jsonb_array_elements(
                 case when jsonb_typeof(lc.evidence)='array' then lc.evidence else '[]'::jsonb end
               ) evidence_item
               where lc.title_id=b.id and lc.status='APPROVED' and lc.reviewed_by is not null and lc.reviewed_at is not null
                 and evidence_item->>'grantId' is not null
             ), '[]'::jsonb) as legal_grant_ids,
             exists(
               select 1 from bridge_qc_cases q
               where q.title_id=b.id and q.status='PASSED'
                 and q.reviewer_findings->0->>'masterKey'=b.master_key
                 and q.reviewer_findings->0->>'posterKey'=b.poster_key
             ) as qc_approved,
             g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status,
             active_license.id as active_title_license_id,
             active_license.rights_grant_id as license_rights_grant_id,
             active_license.effective_at as license_effective_at,
             active_license.expires_at as license_expires_at,
             active_license.agreement_version as license_agreement_version,
             active_license.rights_owner_share_percent as license_rights_owner_share_percent,
             active_license.distributor_share_percent as license_distributor_share_percent
      from bridge_titles b
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      left join bridge_title_gate_certifications g on g.title_id = b.id
      left join lateral (
        select tl.id,tl.rights_grant_id,tl.effective_at,tl.expires_at,tl.agreement_version,
               tl.rights_owner_share_percent,tl.distributor_share_percent
        from bridge_title_licenses tl
        where tl.title_id=b.id and tl.owner_user_id=b.owner_user_id
          and tl.status in ('APPROVED','AUTHORIZED') and tl.revoked_at is null
          and tl.owner_accepted_at is not null and tl.owner_accepted_by=tl.owner_user_id
          and tl.approved_at is not null and tl.approved_by is not null
          and tl.agreement_document_id is not null
          and tl.approved_rights_model = case
            when tl.exclusivity='NON_EXCLUSIVE' then 'DIGITAL_NON_EXCLUSIVE'
            when tl.exclusivity='EXCLUSIVE' then 'DIGITAL_EXCLUSIVE'
            else null
          end
          and tl.approved_term_type='FIXED_TERM'
          and tl.approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED'
          and tl.exclusivity in ('EXCLUSIVE','NON_EXCLUSIVE')
          and tl.effective_at <= now() and tl.expires_at > now()
          and exists (
            select 1 from bridge_rights_grants rg
            where rg.id=tl.rights_grant_id and rg.title_id=tl.title_id and rg.status='VALID'
              and rg.exclusivity=tl.exclusivity
              and rg.window_start=tl.effective_at and rg.window_end=tl.expires_at
          )
          and exists (
            select 1 from bridge_legal_evidence_reviews er
            where er.title_id=tl.title_id and er.source_kind='creator_document'
              and er.document_id=tl.agreement_document_id and er.decision='ACCEPTED_AS_EVIDENCE'
              and er.reviewer_user_id is not null and er.reviewed_at is not null
              and upper(er.reviewer_role) in ('LEGAL_REVIEWER','SUPER_ADMIN')
          )
          and exists (
            select 1 from bridge_title_document_links dl
            join bridge_legal_evidence_reviews er
              on er.title_id=dl.title_id and er.document_id=dl.document_id
            where dl.title_id=tl.title_id
              and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
              and er.source_kind='creator_document' and er.decision='ACCEPTED_AS_EVIDENCE'
              and er.reviewer_user_id is not null and er.reviewed_at is not null
              and upper(er.reviewer_role) in ('LEGAL_REVIEWER','SUPER_ADMIN')
          )
        order by tl.approved_at desc limit 1
      ) active_license on true
      order by b.updated_at desc
      limit 200
    `;

    const grants = await sql<BridgeRightsGrant & {
      title_id: string;
      evidence: Array<{ commercialTerms?: CommercialTermsSummary }> | null;
    }>`
      select id, title_id, status, territories, languages, media, window_start, window_end, exclusivity, evidence
      from bridge_rights_grants where status = 'VALID'
    `;

    const mappingIntegrityIssues = await sql<{
      loop_title_id: string;
      bridge_title_id: string | null;
      loop_title_name: string;
      bridge_title_name: string | null;
      publication_bridge_title_id: string | null;
      authorization_status: string | null;
    }>`
      select l.id as loop_title_id, l.bridge_title_id, l.title as loop_title_name,
             b.name as bridge_title_name, p.bridge_title_id as publication_bridge_title_id,
             p.authorization_status
      from loop_titles l
      left join bridge_titles b on b.id = l.bridge_title_id
      left join bridge_loop_publications p on p.loop_title_id = l.id
      where p.id is null
         or p.bridge_title_id is distinct from l.bridge_title_id
         or b.id is null
         or lower(trim(l.title)) is distinct from lower(trim(b.name))
      order by l.created_at desc
      limit 100
    `;

    return {
      mappingIntegrityIssues: mappingIntegrityIssues.map((row) => ({
        loopTitleId: row.loop_title_id,
        loopTitle: row.loop_title_name,
        bridgeTitleId: row.bridge_title_id,
        bridgeTitle: row.bridge_title_name,
        publicationBridgeTitleId: row.publication_bridge_title_id,
        authorizationStatus: row.authorization_status,
        reasons: [
          ...(!row.bridge_title_id || !row.bridge_title_name ? ["Loop projection has no valid Bridge title reference."] : []),
          (!row.publication_bridge_title_id ? ["Loop projection has no Bridge publication authorization record."] : []),
          (row.publication_bridge_title_id && row.publication_bridge_title_id !== row.bridge_title_id ? ["Publication and Loop projection reference different Bridge title IDs."] : []),
          (row.bridge_title_name && row.loop_title_name.trim().toLocaleLowerCase() !== row.bridge_title_name.trim().toLocaleLowerCase() ? ["Loop title label differs from the authoritative Bridge title name."] : []),
        ],
      })),
      titles: rows.map((r) => {
        const mappingIntegrityOk = !r.loop_title_id || (
          r.loop_bridge_title_id === r.id &&
          String(r.loop_title_name || "").trim().toLocaleLowerCase() === r.name.trim().toLocaleLowerCase()
        );
        const readiness = evaluateLoopPublicationReadiness({
          id: r.id,
          name: r.name,
          status: r.status,
          language: r.language,
          synopsis: r.synopsis,
          content_type: r.content_type,
          year: r.year,
          runtime_minutes: r.runtime_minutes,
          master_key: r.master_key,
          poster_key: r.poster_key,
          qc_approved: Boolean(r.qc_approved),
          legal_grant_ids: Array.isArray(r.legal_grant_ids) ? r.legal_grant_ids : [],
          active_license: r.active_title_license_id && r.license_rights_grant_id && r.license_effective_at && r.license_expires_at
            ? {
                id: r.active_title_license_id,
                rights_grant_id: r.license_rights_grant_id,
                effective_at: r.license_effective_at,
                expires_at: r.license_expires_at,
                agreement_version: r.license_agreement_version || "",
                rights_owner_share_percent: r.license_rights_owner_share_percent ?? 0,
                distributor_share_percent: r.license_distributor_share_percent ?? 0,
              }
            : null,
          publication: r.loop_title_id
            ? {
                loop_title_id: r.loop_title_id,
                territories: r.territories,
                languages: r.languages,
                exploitation_models: r.exploitation_models,
                window_start: r.window_start,
                window_end: r.window_end,
                mapping_integrity_ok: mappingIntegrityOk,
              }
            : null,
          ott_preparation_status: r.ott_preparation_status,
          packaging_status: r.packaging_status,
          curation_status: r.curation_status,
          delivery_status: r.delivery_status,
        }, grants);

        const publicationWindowEnded = Boolean(
          r.window_end && new Date(r.window_end).getTime() <= Date.now(),
        );
        const effectiveAuthorizationStatus =
          publicationWindowEnded && ["AUTHORIZED", "LIVE"].includes((r.authorization_status || "").toUpperCase())
            ? "EXPIRED"
            : (r.authorization_status?.toUpperCase() || "PENDING");

        return {
          id: r.id,
          slug: r.slug,
          name: r.name,
          bridgeStatus: r.status,
          language: r.language,
          hasMaster: Boolean(r.master_key),
          hasPoster: Boolean(r.poster_key),
          ready: readiness.ready,
          blockers: readiness.blockers,
          publication: r.loop_title_id
            ? {
                destination: "CRAYONS_LOOP" as const,
                loopTitleId: r.loop_title_id,
                mappingIntegrity: mappingIntegrityOk ? "MATCHED" as const : "MISMATCH" as const,
                authorizationStatus: effectiveAuthorizationStatus as DistributionAuthorizationStatus,
                territories: r.territories || [],
                languages: r.languages || [],
                exploitationModels: r.exploitation_models || [],
                windowStart: iso(r.window_start),
                windowEnd: iso(r.window_end),
                loopStatus: publicationWindowEnded && r.published ? "expired" : r.loop_status,
                listed: Boolean(r.listed) && !publicationWindowEnded,
                published: Boolean(r.published) && !publicationWindowEnded,
                playbackPath: r.playback_path,
              }
            : null,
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

    if (!data.windowStart || !data.windowEnd) {
      throw new Error("An explicit, owner-approved distribution term is mandatory.");
    }
    if (new Date(data.windowEnd) <= new Date(data.windowStart)) {
      throw new Error("Distribution window end date must be strictly after window start date.");
    }
    if (data.accessTier !== "TVOD" || data.exploitationModels.length !== 1 || data.exploitationModels[0] !== "TVOD") {
      throw new Error("Consumer access tier must be covered by the requested exploitation models.");
    }
    return (await getSql()).transaction(async (sql) => {
      await sql`select id from bridge_titles where id=${data.bridgeTitleId} for update`;
      const [activeLicense] = await sql<{
        id: string; rights_grant_id: string; status: string; effective_at: string | Date;
        expires_at: string | Date; owner_user_id: string; exclusivity: string;
        rights_owner_share_percent: number | string | null;
        distributor_share_percent: number | string | null;
        approved_rights_model: string; approved_term_type: string;
        approved_third_party_distribution_policy: string; agreement_document_id: string;
      }>`select id,rights_grant_id,status,effective_at,expires_at,owner_user_id,exclusivity,
          rights_owner_share_percent,distributor_share_percent,approved_rights_model,
          approved_term_type,approved_third_party_distribution_policy,agreement_document_id
        from bridge_title_licenses
        where title_id=${data.bridgeTitleId} and status in ('APPROVED','AUTHORIZED')
          and owner_accepted_at is not null and approved_at is not null and approved_by is not null
          and agreement_document_id is not null
          and approved_rights_model='DIGITAL_NON_EXCLUSIVE'
          and approved_term_type='FIXED_TERM'
          and approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED'
          and exclusivity='NON_EXCLUSIVE'
          and effective_at <= now() and expires_at > now()
          and exists (
            select 1 from bridge_legal_evidence_reviews r
            where r.title_id=bridge_title_licenses.title_id
              and r.source_kind='creator_document'
              and r.document_id=bridge_title_licenses.agreement_document_id
              and r.decision='ACCEPTED_AS_EVIDENCE'
          )
          and exists (
            select 1 from bridge_title_document_links dl
            join bridge_legal_evidence_reviews r
              on r.title_id=dl.title_id and r.document_id=dl.document_id
            where dl.title_id=bridge_title_licenses.title_id
              and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
              and r.source_kind='creator_document'
              and r.decision='ACCEPTED_AS_EVIDENCE'
          )
        order by approved_at desc limit 1 for update`;
      if (!activeLicense) throw new Error("No Bridge-approved owner-consented title licence is active.");
      if (!data.windowStart || !data.windowEnd ||
          new Date(activeLicense.effective_at).toISOString() !== new Date(data.windowStart).toISOString() ||
          new Date(activeLicense.expires_at).toISOString() !== new Date(data.windowEnd).toISOString()) {
        throw new Error("Destination window must exactly match the owner-accepted Bridge licence term.");
      }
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
      if (preflight.rightsGrantId !== activeLicense.rights_grant_id) {
        throw new Error("Publication rights grant does not match the approved title licence.");
      }
      if (
        !data.windowStart || !data.windowEnd ||
        new Date(activeLicense.effective_at).toISOString() !== new Date(data.windowStart).toISOString() ||
        new Date(activeLicense.expires_at).toISOString() !== new Date(data.windowEnd).toISOString()
      ) {
        throw new Error("Loop destination window must exactly match the owner-accepted Bridge licence term.");
      }
      if (
        Number(activeLicense.rights_owner_share_percent) !== 80 ||
        Number(activeLicense.distributor_share_percent) !== 20 ||
        Number(preflight.commercialTerms?.rightsOwnerSharePct) !== 80 ||
        Number(preflight.commercialTerms?.distributorSharePct) !== 20
      ) {
        throw new Error("Approved title licence and Bridge grant do not share the required 80:20 TVOD commercial terms.");
      }
      const title = preflight.title;
      const [qcCase] = await sql<{ id: string }>`select id from bridge_qc_cases
        where title_id=${title.id} and status='PASSED'
          and reviewer_findings->0->>'masterKey'=${title.master_key}
          and reviewer_findings->0->>'posterKey'=${title.poster_key}
        order by reviewed_at desc limit 1`;
      const [legalCase] = await sql<{ id: string }>`select id from bridge_legal_cases
        where title_id=${title.id} and status='APPROVED'
          and evidence->0->>'grantId'=${preflight.rightsGrantId}
        order by reviewed_at desc limit 1`;
      if (!qcCase || !legalCase) {
        throw new Error("Current asset QC and grant-specific Legal approval are required for the Loop destination package.");
      }
      const assetRows = await sql<{
        asset_version_id: string; kind: string; verified_object_key: string | null;
        storage_provider: string | null; storage_bucket: string | null;
        storage_verified_at: string | Date | null; checksum_sha256: string | null;
        byte_size: number | string | null; storage_business_state: string;
        restore_state: string; legal_hold: boolean; commercial_hold: boolean;
      }>`select id as asset_version_id,kind,verified_object_key,storage_provider,storage_bucket,
          storage_verified_at,checksum_sha256,byte_size,storage_business_state,restore_state,
          legal_hold,commercial_hold
        from bridge_assets
        where title_id=${title.id}
          and (
            (kind='master' and (s3_key=${title.master_key} or verified_object_key=${title.master_key}))
            or
            (kind in ('poster','poster_vertical') and (s3_key=${title.poster_key} or verified_object_key=${title.poster_key}))
          )
        order by created_at desc`;
      const masterAsset = assetRows.find((asset) => asset.kind === "master");
      const posterAsset = assetRows.find((asset) => asset.kind === "poster" || asset.kind === "poster_vertical");
      const verifiedAsset = (asset: typeof assetRows[number] | undefined) =>
        Boolean(
          asset?.asset_version_id && asset.verified_object_key &&
          asset.storage_provider === "OCI" && asset.storage_bucket &&
          asset.storage_verified_at && /^[a-f0-9]{64}$/i.test(asset.checksum_sha256 || "") &&
          Number.isSafeInteger(Number(asset.byte_size)) && Number(asset.byte_size) > 0 &&
          asset.storage_business_state.toUpperCase() === "ACTIVE" &&
          asset.restore_state.toUpperCase() === "READY" &&
          !asset.legal_hold && !asset.commercial_hold
        );
      if (!masterAsset || !posterAsset || !verifiedAsset(masterAsset) || !verifiedAsset(posterAsset)) {
        throw new Error("Loop package requires current OCI-verified Primary master and poster asset provenance.");
      }
      const existing = await sql<{ id: string }>`select id from loop_titles where bridge_title_id=${title.id} limit 1`;
      const loopTitleId = existing[0]?.id ?? randomUUID();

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
            titleLicenseId: activeLicense.id,
            authorizationVersion: 1,
            authorizedBy: actor.userId,
            commercialTerms: preflight.commercialTerms || null,
          })}::jsonb,
          'approved', true, true, false, ${data.accessTier}, now()
        )
        on conflict (bridge_title_id) do update set
          slug=excluded.slug,title=excluded.title,synopsis=excluded.synopsis,
          content_type=excluded.content_type,language=excluded.language,year=excluded.year,
          duration_minutes=excluded.duration_minutes,poster_path=excluded.poster_path,
          playback_path=excluded.playback_path,status='approved',listed=true,published=true,
          access_tier=excluded.access_tier,metadata=excluded.metadata,updated_at=now()
      `;
      await sql`
        insert into bridge_loop_publications (
          id, bridge_title_id, loop_title_id, authorization_status, territories, languages,
          exploitation_models, window_start, window_end, approved_by, approved_at, metadata,
          updated_at, rights_grant_id, title_license_id
        ) values (
          ${randomUUID()}, ${title.id}, ${loopTitleId}, 'authorized', ${data.territories}, ${data.languages},
          ${data.exploitationModels}, ${data.windowStart}, ${data.windowEnd},
          ${actor.userId}, now(),
          ${JSON.stringify({
            destination: "CRAYONS_LOOP", commercialTerms: preflight.commercialTerms || null,
            authorizedOperator: actor.userId, rightsGrantId: preflight.rightsGrantId,
            titleLicenseId: activeLicense.id, authorizationVersion: 1,
          })}::jsonb,
          now(), ${preflight.rightsGrantId}, ${activeLicense.id}
        )
        on conflict (bridge_title_id) do update set
          loop_title_id=excluded.loop_title_id,authorization_status='authorized',
          territories=excluded.territories,languages=excluded.languages,
          exploitation_models=excluded.exploitation_models,window_start=excluded.window_start,
          window_end=excluded.window_end,approved_by=excluded.approved_by,approved_at=now(),
          revoked_at=null,metadata=excluded.metadata,rights_grant_id=excluded.rights_grant_id,
          title_license_id=excluded.title_license_id,updated_at=now()
      `;
      await sql`insert into bridge_title_license_destinations(
        license_id,title_id,destination,status,authorized_by,authorized_at,metadata
      ) values (
        ${activeLicense.id},${title.id},'CRAYONS_LOOP','AUTHORIZED',${actor.userId},now(),
        ${JSON.stringify({loopTitleId,rightsGrantId:preflight.rightsGrantId,authorizationVersion:1})}::jsonb
      ) on conflict (license_id,destination) do update set
        status='AUTHORIZED',authorization_version=bridge_title_license_destinations.authorization_version+1,
        authorized_by=excluded.authorized_by,authorized_at=now(),revoked_at=null,metadata=excluded.metadata,updated_at=now()`;
      // Create a title-scoped package only after Bridge has authorized the destination.
      // The database trigger rechecks licence, grant, QC, Legal and evidence gates.
      const [packageVersion] = await sql<{ next_version: number }>`select coalesce(max(package_version),0)+1 as next_version
        from bridge_destination_packages
        where title_id=${title.id} and destination='CRAYONS_LOOP'`;
      const [destinationPackage] = await sql<{ id: string }>`insert into bridge_destination_packages (
          id,title_id,destination,package_version,rights_grant_id,qc_case_id,legal_case_id,
          asset_version_ids,consumer_metadata,monetization,readiness_state,authorized_by,
          authorized_at,commercial_model,distributor_exclusivity,revenue_share_percent
        ) values (
          ${randomUUID()},${title.id},'CRAYONS_LOOP',${packageVersion?.next_version ?? 1},
          ${preflight.rightsGrantId},${qcCase.id},${legalCase.id},
          ${JSON.stringify([masterAsset.asset_version_id,posterAsset.asset_version_id])}::jsonb,
          ${JSON.stringify({titleId:title.id,loopTitleId,slug:title.slug,title:title.name,language:title.language})}::jsonb,
          ${JSON.stringify({accessTier:data.accessTier,commercialTerms:preflight.commercialTerms || null})}::jsonb,
          'AUTHORIZED',${actor.userId},now(),'REVENUE_SHARE','NON_EXCLUSIVE',20
        ) returning id`;
      if (!destinationPackage?.id) throw new Error("Authorized Loop destination package was not created.");
      // Title licence approval remains distinct from each destination authorization.
      const [owner] = await sql<{ owner_user_id: string }>`select owner_user_id from bridge_titles where id=${title.id}`;
      await sql`insert into bridge_notifications(
        event_key,recipient_user_id,category,title,message,target_path,source_type,source_id
      ) values (
        ${`title-license:${activeLicense.id}:destination:CRAYONS_LOOP:authorized:v1`},${owner.owner_user_id},'LICENSING',
        ${`Your title is licensed to Crayons Loop: ${title.name}`},
        ${`Bridge authorized Crayons Loop. Digital TVOD, non-exclusive, 80% rights-holder share / 20% Loop commission, worldwide, ${data.languages.join(", ")}; valid ${data.windowStart} to ${data.windowEnd}.`},
        ${`/title/${title.id}?tab=licensing`},'bridge_title',${title.id}
      ) on conflict(event_key) do nothing`;
      await writeAudit({
        actorUserId: actor.userId, action: "distribution.authorize_loop",
        entityType: "bridge_title", entityId: title.id,
        metadata: { destination:"CRAYONS_LOOP",loopTitleId,rightsGrantId:preflight.rightsGrantId,
          titleLicenseId:activeLicense.id,territories:data.territories,languages:data.languages,
          exploitationModels:data.exploitationModels,windowStart:data.windowStart,windowEnd:data.windowEnd },
      },sql);
      return {ok:true,loopTitleId,titleLicenseId:activeLicense.id,destinationPackageId:destinationPackage.id,status:"AUTHORIZED" as const};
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
      await sql`
        update bridge_title_license_destinations
        set status='SUSPENDED', authorization_version=authorization_version+1, updated_at=now()
        where title_id=${data.bridgeTitleId} and destination='CRAYONS_LOOP' and status='AUTHORIZED'
      `;
      const [owner] = await sql<{owner_user_id:string}> `select owner_user_id from bridge_titles where id=${data.bridgeTitleId}`;
      if (owner?.owner_user_id) await sql`
        insert into bridge_notifications(event_key,recipient_user_id,category,title,message,target_path,source_type,source_id)
        values (
          ${'loop:' + data.bridgeTitleId + ':suspended:' + new Date().toISOString()},
          ${owner.owner_user_id},'LICENSING','Crayons Loop publication suspended',
          ${'Bridge suspended the Crayons Loop destination. Reason: ' + (data.reason || 'Operational suspension')},
          ${'/title/' + data.bridgeTitleId + '?tab=licensing'},'bridge_title',${data.bridgeTitleId}
        ) on conflict(event_key) do nothing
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
      await sql`
        update bridge_title_license_destinations
        set status='REVOKED', revoked_at=now(), authorization_version=authorization_version+1, updated_at=now()
        where title_id=${data.bridgeTitleId} and destination='CRAYONS_LOOP' and status in ('AUTHORIZED','SUSPENDED')
      `;
      const [owner] = await sql<{owner_user_id:string}> `select owner_user_id from bridge_titles where id=${data.bridgeTitleId}`;
      if (owner?.owner_user_id) await sql`
        insert into bridge_notifications(event_key,recipient_user_id,category,title,message,target_path,source_type,source_id)
        values (
          ${'loop:' + data.bridgeTitleId + ':revoked:' + new Date().toISOString()},
          ${owner.owner_user_id},'LICENSING','Crayons Loop publication revoked',
          'Bridge revoked the Crayons Loop destination authorization. The title is no longer listed or playable through this destination.',
          ${'/title/' + data.bridgeTitleId + '?tab=licensing'},'bridge_title',${data.bridgeTitleId}
        ) on conflict(event_key) do nothing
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
