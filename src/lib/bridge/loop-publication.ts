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
import { JANANAM_TITLE_ID, validateLoopCommercialTerms } from "./loop-commercial-terms";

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

type LoopPublicationAsset = {
  asset_version_id: string;
  title_id: string;
  asset_group: string;
  asset_type: string;
  version: number;
  s3_key: string;
  checksum_sha256: string | null;
  byte_size: number | string | null;
  processing_state: string;
  qc_case_id: string | null;
  storage_provider: string | null;
  storage_bucket: string | null;
  verified_object_key: string | null;
  storage_verified_at: string | Date | null;
  storage_checksum_sha256: string | null;
  storage_byte_size: number | string | null;
  storage_business_state: string | null;
  restore_state: string | null;
  legal_hold: boolean | null;
  commercial_hold: boolean | null;
};

type LoopPublicationAssetSet = {
  master: LoopPublicationAsset | null;
  poster: LoopPublicationAsset | null;
};

function isLoopPublicationAssetStorageVerified(asset: LoopPublicationAsset | null | undefined): boolean {
  return Boolean(
    asset &&
    asset.processing_state === "PASSED" &&
    /^[a-f0-9]{64}$/i.test(asset.checksum_sha256 || "") &&
    Number.isSafeInteger(Number(asset.byte_size)) && Number(asset.byte_size) > 0 &&
    asset.storage_provider === "OCI" &&
    Boolean(asset.storage_bucket?.trim()) &&
    asset.verified_object_key === asset.s3_key &&
    asset.storage_verified_at &&
    asset.storage_checksum_sha256?.toLowerCase() === asset.checksum_sha256?.toLowerCase() &&
    Number(asset.storage_byte_size) === Number(asset.byte_size) &&
    asset.storage_business_state?.toUpperCase() === "ACTIVE" &&
    asset.restore_state?.toUpperCase() === "READY" &&
    asset.legal_hold === false &&
    asset.commercial_hold === false
  );
}

async function loadLoopPublicationAssets(
  sql: Sql,
  titleIds: string[],
): Promise<Map<string, LoopPublicationAssetSet>> {
  const result = new Map<string, LoopPublicationAssetSet>();
  if (titleIds.length === 0) return result;

  const rows = await sql<LoopPublicationAsset>`
    select distinct on (v.title_id, v.asset_group)
      v.id as asset_version_id, v.title_id, v.asset_group, v.asset_type, v.version,
      v.s3_key, v.checksum_sha256, v.byte_size, v.processing_state,
      qc.id as qc_case_id,
      a.storage_provider, a.storage_bucket, a.verified_object_key, a.storage_verified_at,
      a.checksum_sha256 as storage_checksum_sha256, a.byte_size as storage_byte_size,
      a.storage_business_state, a.restore_state, a.legal_hold, a.commercial_hold
    from bridge_titles t
    join bridge_asset_versions v on v.title_id=t.id and (
      (v.asset_group='VIDEO' and t.master_key is not null and v.s3_key=t.master_key)
      or
      (v.asset_group='ARTWORK' and t.poster_key is not null and v.s3_key=t.poster_key)
    )
    left join lateral (
      select a.storage_provider, a.storage_bucket, a.verified_object_key, a.storage_verified_at,
        a.checksum_sha256, a.byte_size, a.storage_business_state, a.restore_state,
        a.legal_hold, a.commercial_hold
      from bridge_assets a
      where a.title_id=v.title_id and a.s3_key=v.s3_key
      order by a.created_at desc
      limit 1
    ) a on true
    left join lateral (
      select q.id
      from bridge_qc_cases q
      where q.title_id=v.title_id and q.asset_version_id=v.id
        and q.status='PASSED' and q.reviewed_by is not null and q.reviewed_at is not null
      order by q.reviewed_at desc
      limit 1
    ) qc on true
    where t.id = any(${titleIds})
    order by v.title_id, v.asset_group, v.version desc, v.created_at desc
  `;

  for (const row of rows) {
    const current = result.get(row.title_id) ?? { master: null, poster: null };
    if (row.asset_group === "VIDEO") current.master = row;
    if (row.asset_group === "ARTWORK") current.poster = row;
    result.set(row.title_id, current);
  }
  return result;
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
    return {
      eligible: false,
      reasons: ["Title record does not exist in Crayons Bridge."],
      assetVersions: { master: null, poster: null },
    };
  }

  const reasons: string[] = [];
  if (!title.name.trim() || !title.synopsis.trim() || !title.language.trim() ||
      !title.content_type || !title.year || !title.runtime_minutes || title.runtime_minutes <= 0) {
    reasons.push("Complete title metadata (name, synopsis, language, type, year and runtime) is required before Loop publication.");
  }
  const assetReadiness = await loadLoopPublicationAssets(sql, [titleId]);
  const assetVersions = assetReadiness.get(titleId) ?? { master: null, poster: null };
  if (!rightsRequest || !rightsRequest.windowStart || !rightsRequest.windowEnd ||
      !rightsRequest.territories.length || !rightsRequest.languages.length ||
      rightsRequest.exploitationModels.length!==1 || rightsRequest.exploitationModels[0]!=="TVOD") {
    reasons.push("Loop requires this title's recorded territory, language, TVOD exploitation and explicit start/end dates.");
  }
  if (titleId === JANANAM_TITLE_ID && rightsRequest &&
      (rightsRequest.territories.length !== 1 || rightsRequest.territories[0] !== "WORLDWIDE" ||
       rightsRequest.languages.length !== 1 || rightsRequest.languages[0] !== "Malayalam")) {
    reasons.push("Jananam's Loop grant must be WORLDWIDE and Malayalam; this rule does not apply to other titles.");
  }


  // 1. QC & Master verification
  if (!title.master_key) {
    reasons.push("Technical QC master video asset is missing.");
  }

  // 2. Rights readiness verification
  const validRightsStatuses = [
    "LICENSING_READY",
    "LIVE_FOR_BUYERS",
    "LICENSED",
    "DELIVERED",
  ];
  if (!validRightsStatuses.includes(title.status)) {
    reasons.push(
      `Underlying rights clearance and lifecycle status (${title.status}) is not distribution-ready. Must reach at least LICENSING_READY.`,
    );
  }

  let rightsGrantId: string | null = null;
  let rightsGrantExclusivity: string | undefined;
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
    rightsGrantExclusivity = coveringGrant?.exclusivity;
    if (!coveringGrant) {
      reasons.push(
        "No active Bridge rights grant covers the requested Loop destination, territory, language, exploitation model, and window.",
      );
    }
    const grantWindowCoversRequest = Boolean(
      coveringGrant?.window_start && coveringGrant?.window_end &&
      rightsRequest.windowStart && rightsRequest.windowEnd &&
      new Date(coveringGrant.window_start).getTime() <= new Date(rightsRequest.windowStart).getTime() &&
      new Date(coveringGrant.window_end).getTime() >= new Date(rightsRequest.windowEnd).getTime()
    );
    if (coveringGrant && !grantWindowCoversRequest) {
      reasons.push("The matching rights grant must contain explicit start and end dates covering the full Loop publication window.");
    }
  }

  const [ownerAcceptedLicense] = rightsGrantId ? await sql<{
    id: string;
    agreement_version: string;
    rights_owner_share_percent: number | string | null;
    distributor_share_percent: number | string | null;
    effective_at: string | Date;
    expires_at: string | Date;
  }>`
    select l.id,l.agreement_version,l.rights_owner_share_percent,l.distributor_share_percent,
      l.effective_at,l.expires_at
    from bridge_title_licenses l
    where l.title_id=${titleId} and l.rights_grant_id=${rightsGrantId}
      and exists (
        select 1 from bridge_rights_grants g
        where g.id=l.rights_grant_id and g.title_id=l.title_id and g.status='VALID'
          and g.exclusivity=l.exclusivity
          and g.window_start=l.effective_at and g.window_end=l.expires_at
      )
      and l.status in ('APPROVED','AUTHORIZED')
      and l.owner_accepted_at is not null and l.approved_at is not null and l.approved_by is not null
      and l.agreement_document_id is not null
      and l.approved_rights_model = case
        when l.exclusivity='NON_EXCLUSIVE' then 'DIGITAL_NON_EXCLUSIVE'
        when l.exclusivity='EXCLUSIVE' then 'DIGITAL_EXCLUSIVE'
        else null
      end
      and l.approved_term_type='FIXED_TERM'
      and l.approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED'
      and l.exclusivity in ('EXCLUSIVE','NON_EXCLUSIVE')
      and l.effective_at <= now() and l.expires_at > now()
      and exists (
        select 1 from bridge_legal_evidence_reviews r
        where r.title_id=l.title_id and r.source_kind='creator_document'
          and r.document_id=l.agreement_document_id and r.decision='ACCEPTED_AS_EVIDENCE'
      )
      and exists (
        select 1 from bridge_title_document_links dl
        join bridge_legal_evidence_reviews r on r.title_id=dl.title_id and r.document_id=dl.document_id
        where dl.title_id=l.title_id
          and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
          and r.source_kind='creator_document' and r.decision='ACCEPTED_AS_EVIDENCE'
      )
    order by l.approved_at desc limit 1
  ` : [];
  if (!ownerAcceptedLicense) reasons.push("An owner-accepted, independently approved, unexpired title licence matching this rights grant is required.");
  if (ownerAcceptedLicense && rightsRequest &&
      (new Date(ownerAcceptedLicense.effective_at).toISOString() !== new Date(rightsRequest.windowStart || "").toISOString() ||
       new Date(ownerAcceptedLicense.expires_at).toISOString() !== new Date(rightsRequest.windowEnd || "").toISOString())) {
    reasons.push("The publication window must exactly match the owner-accepted title licence window.");
  }

  const reviews = await sql<{ legal_ok: boolean }>`
    select exists(
      select 1
      from bridge_legal_cases l
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(l.evidence)='array' then l.evidence else '[]'::jsonb end
      ) evidence_item
      where l.title_id=${titleId} and l.status='APPROVED'
        and evidence_item->>'grantId'=${rightsGrantId}
    ) as legal_ok
  `;
  if (!reviews[0]?.legal_ok) reasons.push("Recorded legal approval for this license is required.");
  if (!assetVersions.master || !isLoopPublicationAssetStorageVerified(assetVersions.master))
    reasons.push("A current immutable master asset version with matching OCI checksum and byte-size verification is required.");
  else if (!assetVersions.master.qc_case_id)
    reasons.push("QC approval must reference the current master asset version.");
  if (!assetVersions.poster || !isLoopPublicationAssetStorageVerified(assetVersions.poster))
    reasons.push("A current immutable poster/artwork asset version with matching OCI checksum and byte-size verification is required.");
  else if (!assetVersions.poster.qc_case_id)
    reasons.push("QC approval must reference the current poster/artwork asset version.");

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
    ? await sql<{ evidence: Array<{ commercialTerms?: CommercialTermsSummary }> | null }>`
    select evidence from bridge_rights_grants where id=${rightsGrantId}
  `
    : [];
  const commercialTerms = licenses[0]?.evidence?.find(
    (entry) => entry?.commercialTerms?.agreementVersion === ownerAcceptedLicense?.agreement_version,
  )?.commercialTerms;
  if (ownerAcceptedLicense && commercialTerms &&
      (Number(ownerAcceptedLicense.rights_owner_share_percent) !== commercialTerms.rightsOwnerSharePct ||
       Number(ownerAcceptedLicense.distributor_share_percent) !== commercialTerms.distributorSharePct)) {
    reasons.push("Approved title licence commercial shares must exactly match the commercial terms attached to this rights grant.");
  }
  const commercialValidation = validateLoopCommercialTerms(
    titleId,
    commercialTerms,
    rightsRequest?.exploitationModels,
    rightsGrantExclusivity,
  );
  if (!commercialValidation.valid) reasons.push(commercialValidation.reason);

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
    assetVersions,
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
      const territories = Array.isArray(grant.territories)
        ? grant.territories.filter((value): value is string => typeof value === "string" && value.trim().length > 0)
        : [];
      const languages = Array.isArray(grant.languages) && grant.languages.includes(title.language)
        ? [title.language]
        : [];
      const grantedModels = Array.isArray(grant.media) && grant.media.includes("TVOD")
        ? ["TVOD"]
        : [];
      if (!territories.length || !languages.length || !grantedModels.length) continue;
      const candidate = {
        destination: "CRAYONS_LOOP" as const,
        territories,
        languages,
        exploitationModels: grantedModels,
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
        reasons: ["No current VALID Bridge grant covers this title's recorded territory, original language and TVOD exploitation with an explicit active window."],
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
      loop_title_id: string | null;
      authorization_status: string | null;
      window_start: string | Date | null;
      window_end: string | Date | null;
      territories: string[] | null;
      languages: string[] | null;
      exploitation_models: string[] | null;
      loop_status: string | null;
      listed: boolean | null;
      published: boolean | null;
      playback_path: string | null;
      legal_grant_ids: string[] | null;
      ott_preparation_status: string | null;
      packaging_status: string | null;
      curation_status: string | null;
      delivery_status: string | null;
      content_type: string | null;
      active_title_license_id: string | null;
      license_agreement_version: string | null;
      license_rights_owner_share_percent: number | string | null;
      license_distributor_share_percent: number | string | null;
    }>`
      select b.id, b.slug, b.name, b.status, b.language, b.content_type, b.master_key, b.poster_key,
             b.synopsis, b.year, b.runtime_minutes,
             p.loop_title_id, p.authorization_status, p.window_start, p.window_end,
             p.territories, p.languages, p.exploitation_models,
             l.status as loop_status, l.listed, l.published, l.playback_path,
             active_license.id as active_title_license_id,
             active_license.agreement_version as license_agreement_version,
             active_license.rights_owner_share_percent as license_rights_owner_share_percent,
             active_license.distributor_share_percent as license_distributor_share_percent,
             coalesce((
               select jsonb_agg(distinct evidence_item->>'grantId')
               from bridge_legal_cases lc
               cross join lateral jsonb_array_elements(
                 case when jsonb_typeof(lc.evidence)='array' then lc.evidence else '[]'::jsonb end
               ) evidence_item
               where lc.title_id=b.id and lc.status='APPROVED'
                 and evidence_item->>'grantId' is not null
             ), '[]'::jsonb) as legal_grant_ids,
             g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status
      from bridge_titles b
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      left join bridge_title_gate_certifications g on g.title_id = b.id
      left join lateral (
        select l.id,l.agreement_version,l.rights_owner_share_percent,l.distributor_share_percent
        from bridge_title_licenses l
        where l.id=p.title_license_id and l.title_id=b.id and l.rights_grant_id=p.rights_grant_id
          and exists (
            select 1 from bridge_rights_grants g
            where g.id=l.rights_grant_id and g.title_id=l.title_id and g.status='VALID'
              and g.exclusivity=l.exclusivity
              and g.window_start=l.effective_at and g.window_end=l.expires_at
          )
          and l.status in ('APPROVED','AUTHORIZED')
          and l.owner_accepted_at is not null and l.approved_at is not null and l.approved_by is not null
          and l.agreement_document_id is not null
          and l.approved_rights_model = case
        when l.exclusivity='NON_EXCLUSIVE' then 'DIGITAL_NON_EXCLUSIVE'
        when l.exclusivity='EXCLUSIVE' then 'DIGITAL_EXCLUSIVE'
        else null
      end
          and l.approved_term_type='FIXED_TERM'
          and l.approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED'
          and l.exclusivity in ('EXCLUSIVE','NON_EXCLUSIVE')
          and l.effective_at <= now() and l.expires_at > now()
          and l.effective_at=p.window_start and l.expires_at=p.window_end
          and exists (
            select 1 from bridge_legal_evidence_reviews r
            where r.title_id=l.title_id and r.source_kind='creator_document'
              and r.document_id=l.agreement_document_id and r.decision='ACCEPTED_AS_EVIDENCE'
          )
          and exists (
            select 1 from bridge_title_document_links dl
            join bridge_legal_evidence_reviews r on r.title_id=dl.title_id and r.document_id=dl.document_id
            where dl.title_id=l.title_id
              and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
              and r.source_kind='creator_document' and r.decision='ACCEPTED_AS_EVIDENCE'
          )
        order by l.approved_at desc limit 1
      ) active_license on true
      order by b.updated_at desc
      limit 200
    `;

    const assetReadiness = await loadLoopPublicationAssets(sql, rows.map((row) => row.id));
    const grants = await sql<BridgeRightsGrant & { title_id: string; evidence: Array<{ commercialTerms?: CommercialTermsSummary }> | null }>`
      select id, title_id, status, territories, languages, media, window_start, window_end, exclusivity, evidence
      from bridge_rights_grants where status = 'VALID'
    `;

    return {
      titles: rows.map((r) => {
        const coveringGrant = r.loop_title_id
          ? findCoveringRightsGrant(
              grants.filter((grant) => grant.title_id === r.id),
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
        const grantWindowCoversPublication = Boolean(
          coveringGrant?.window_start && coveringGrant?.window_end && r.window_start && r.window_end &&
          new Date(coveringGrant.window_start).getTime() <= new Date(r.window_start).getTime() &&
          new Date(coveringGrant.window_end).getTime() >= new Date(r.window_end).getTime()
        );
        const commercialTerms = grants.find((grant) => grant.id === coveringGrant?.id)?.evidence?.find(
          (entry) => entry?.commercialTerms?.agreementVersion === r.license_agreement_version,
        )?.commercialTerms;
        const commercialValidation = validateLoopCommercialTerms(r.id, commercialTerms, r.exploitation_models || [], coveringGrant?.exclusivity);
        const ownerAcceptedLicense = Boolean(r.active_title_license_id);
        const licenseSharesMatch = Boolean(
          ownerAcceptedLicense &&
          Number(r.license_rights_owner_share_percent) === commercialTerms?.rightsOwnerSharePct &&
          Number(r.license_distributor_share_percent) === commercialTerms?.distributorSharePct &&
          Number(commercialTerms?.rightsOwnerSharePct) + Number(commercialTerms?.distributorSharePct) === 100
        );
        const commercialTermsValid = commercialValidation.valid;
        const currentAssets = assetReadiness.get(r.id) ?? { master: null, poster: null };
        const masterStorageVerified = isLoopPublicationAssetStorageVerified(currentAssets.master);
        const posterStorageVerified = isLoopPublicationAssetStorageVerified(currentAssets.poster);
        const qcApproved = Boolean(
          masterStorageVerified && currentAssets.master?.qc_case_id &&
          posterStorageVerified && currentAssets.poster?.qc_case_id
        );
        const gatesReady =
          r.ott_preparation_status === "READY" &&
          r.packaging_status === "COMPLETE" &&
          r.curation_status === "APPROVED" &&
          r.delivery_status === "READY";
        const publicationWindowEnded = Boolean(
          r.window_end && new Date(r.window_end).getTime() <= Date.now(),
        );
        const publicationWindowOpen = Boolean(
          r.window_start && r.window_end &&
          new Date(r.window_start).getTime() <= Date.now() &&
          new Date(r.window_end).getTime() > Date.now(),
        );
        const effectiveAuthorizationStatus =
          publicationWindowEnded && ["AUTHORIZED", "LIVE"].includes((r.authorization_status || "").toUpperCase())
            ? "EXPIRED"
            : (r.authorization_status?.toUpperCase() || "PENDING");
        const metadataComplete = Boolean(
          r.name?.trim() && r.synopsis?.trim() && r.language?.trim() &&
          r.content_type && r.year && r.runtime_minutes && r.runtime_minutes > 0
        );
        const isReady =
          Boolean(coveringGrant) &&
          grantWindowCoversPublication &&
          ownerAcceptedLicense &&
          licenseSharesMatch &&
          metadataComplete &&
          publicationWindowOpen &&
          legalApproved &&
          commercialTermsValid &&
          qcApproved &&
          gatesReady &&
          [
            "LICENSING_READY",
            "LIVE_FOR_BUYERS",
            "LICENSED",
            "DELIVERED",
          ].includes(r.status) &&
          Boolean(r.master_key) &&
          Boolean(r.poster_key);

        const blockers: string[] = [];
        if (!coveringGrant)
          blockers.push("A matching rights grant and explicit publication dimensions are required");
        if (!grantWindowCoversPublication)
          blockers.push("The matching rights grant must have explicit validity dates covering the full Loop publication window");
        if (!ownerAcceptedLicense)
          blockers.push("An owner-accepted, independently approved title licence matching this exact rights grant and window is required");
        if (ownerAcceptedLicense && !licenseSharesMatch)
          blockers.push("Approved title licence commercial terms do not match this rights grant's recorded commercial terms");
        if (!metadataComplete)
          blockers.push("Complete title metadata (name, synopsis, language, type, year and runtime) is required");
        if (!publicationWindowOpen)
          blockers.push(publicationWindowEnded ? "The Loop publication window has expired" : "An active Loop publication window is required");
        if (!masterStorageVerified)
          blockers.push("A current master asset version with matching OCI checksum and byte-size verification is required");
        else if (!currentAssets.master?.qc_case_id)
          blockers.push("QC approval must reference the current master asset version");
        if (!posterStorageVerified)
          blockers.push("A current poster/artwork asset version with matching OCI checksum and byte-size verification is required");
        else if (!currentAssets.poster?.qc_case_id)
          blockers.push("QC approval must reference the current poster/artwork asset version");
        if (!legalApproved) blockers.push("Legal approval must reference the active rights grant");
        if (!commercialTermsValid) blockers.push(commercialValidation.reason);
        if (r.ott_preparation_status !== "READY") blockers.push("OTT preparation is not certified READY");
        if (r.packaging_status !== "COMPLETE") blockers.push("Consumer packaging is not certified COMPLETE");
        if (r.curation_status !== "APPROVED") blockers.push("Editorial curation is not APPROVED");
        if (r.delivery_status !== "READY") blockers.push("Final delivery is not certified READY");
        if (
          ![
            "LICENSING_READY",
            "LIVE_FOR_BUYERS",
            "LICENSED",
            "DELIVERED",
          ].includes(r.status)
        ) {
          blockers.push(`Rights status (${r.status}) is not cleared for distribution`);
        }
        if (!r.master_key) blockers.push("QC master video is missing");
        if (!r.poster_key) blockers.push("Artwork/poster is missing");

        return {
          id: r.id,
          slug: r.slug,
          name: r.name,
          bridgeStatus: r.status,
          language: r.language,
          hasMaster: Boolean(r.master_key),
          hasPoster: Boolean(r.poster_key),
          hasMasterVersion: masterStorageVerified,
          hasPosterVersion: posterStorageVerified,
          ready: isReady,
          blockers,
          publication: r.loop_title_id
            ? {
                destination: "CRAYONS_LOOP" as const,
                loopTitleId: r.loop_title_id,
                authorizationStatus: effectiveAuthorizationStatus as DistributionAuthorizationStatus,
                territories: r.territories || ["IN"],
                languages: r.languages || [r.language],
                exploitationModels: r.exploitation_models || ["SVOD"],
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
        agreement_version: string;
        approved_rights_model: string; approved_term_type: string;
        approved_third_party_distribution_policy: string; agreement_document_id: string;
      }>`select id,rights_grant_id,status,effective_at,expires_at,owner_user_id,exclusivity,
          rights_owner_share_percent,distributor_share_percent,agreement_version,approved_rights_model,
          approved_term_type,approved_third_party_distribution_policy,agreement_document_id
        from bridge_title_licenses
        where title_id=${data.bridgeTitleId} and status in ('APPROVED','AUTHORIZED')
          and exists (
            select 1 from bridge_rights_grants g
            where g.id=bridge_title_licenses.rights_grant_id
              and g.title_id=bridge_title_licenses.title_id and g.status='VALID'
              and g.exclusivity=bridge_title_licenses.exclusivity
              and g.window_start=bridge_title_licenses.effective_at
              and g.window_end=bridge_title_licenses.expires_at
          )
          and owner_accepted_at is not null and approved_at is not null and approved_by is not null
          and agreement_document_id is not null
          and approved_rights_model = case
            when exclusivity='NON_EXCLUSIVE' then 'DIGITAL_NON_EXCLUSIVE'
            when exclusivity='EXCLUSIVE' then 'DIGITAL_EXCLUSIVE'
            else null
          end
          and approved_term_type='FIXED_TERM'
          and approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED'
          and exclusivity in ('EXCLUSIVE','NON_EXCLUSIVE')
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
      const ownerShare = Number(activeLicense.rights_owner_share_percent);
      const distributorShare = Number(activeLicense.distributor_share_percent);
      const commercialValidation = validateLoopCommercialTerms(
        data.bridgeTitleId,
        preflight.commercialTerms,
        data.exploitationModels,
        activeLicense.exclusivity,
      );
      if (
        !commercialValidation.valid ||
        !Number.isFinite(ownerShare) || !Number.isFinite(distributorShare) ||
        Math.abs(ownerShare + distributorShare - 100) >= 0.0001 ||
        ownerShare !== Number(preflight.commercialTerms?.rightsOwnerSharePct) ||
        distributorShare !== Number(preflight.commercialTerms?.distributorSharePct) ||
        activeLicense.agreement_version !== preflight.commercialTerms?.agreementVersion
      ) {
        throw new Error("Approved title licence and matching Bridge grant must carry the same title-specific commercial terms and agreement version.");
      }
      const title = preflight.title;
      const masterAsset = preflight.assetVersions.master;
      const posterAsset = preflight.assetVersions.poster;
      if (
        !masterAsset || !posterAsset ||
        !isLoopPublicationAssetStorageVerified(masterAsset) ||
        !isLoopPublicationAssetStorageVerified(posterAsset)
      ) {
        throw new Error("Loop package requires current immutable, OCI-verified master and poster asset versions.");
      }
      const [masterQcCase] = await sql<{ id: string }>`select id from bridge_qc_cases
        where id=${masterAsset.qc_case_id} and title_id=${title.id}
          and asset_version_id=${masterAsset.asset_version_id}
          and status='PASSED' and reviewed_by is not null and reviewed_at is not null`;
      const [posterQcCase] = await sql<{ id: string }>`select id from bridge_qc_cases
        where id=${posterAsset.qc_case_id} and title_id=${title.id}
          and asset_version_id=${posterAsset.asset_version_id}
          and status='PASSED' and reviewed_by is not null and reviewed_at is not null`;
      const [legalCase] = await sql<{ id: string }>`select id from bridge_legal_cases l
        where l.title_id=${title.id} and l.status='APPROVED'
          and exists (
            select 1 from jsonb_array_elements(
              case when jsonb_typeof(l.evidence)='array' then l.evidence else '[]'::jsonb end
            ) evidence_item
            where evidence_item->>'grantId'=${preflight.rightsGrantId}
          )
        order by l.reviewed_at desc limit 1`;
      if (!masterQcCase || !posterQcCase || !legalCase) {
        throw new Error("Current master and artwork version-bound QC plus grant-specific Legal approval are required for the Loop destination package.");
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
            titleId: title.id,
            loopTitleId,
            rightsGrantId: preflight.rightsGrantId,
            titleLicenseId: activeLicense.id,
            authorizationVersion: 1,
            authorizedBy: actor.userId,
            commercialTerms: preflight.commercialTerms || null,
            manifestVersion: 1,
            assetVersionIds: [masterAsset.asset_version_id, posterAsset.asset_version_id],
            qcCaseIds: [masterQcCase.id, posterQcCase.id],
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
            source: "crayons-bridge-master-distribution",
            destination: "CRAYONS_LOOP", commercialTerms: preflight.commercialTerms || null,
            authorizedOperator: actor.userId, titleId: title.id, loopTitleId,
            rightsGrantId: preflight.rightsGrantId, titleLicenseId: activeLicense.id,
            authorizationVersion: 1, manifestVersion: 1,
            assetVersionIds: [masterAsset.asset_version_id, posterAsset.asset_version_id],
            qcCaseIds: [masterQcCase.id, posterQcCase.id],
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
        ${JSON.stringify({
          titleId: title.id,
          loopTitleId,
          rightsGrantId: preflight.rightsGrantId,
          titleLicenseId: activeLicense.id,
          authorizationVersion: 1,
          manifestVersion: 1,
          assetVersionIds: [masterAsset.asset_version_id, posterAsset.asset_version_id],
          qcCaseIds: [masterQcCase.id, posterQcCase.id],
        })}::jsonb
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
          ${preflight.rightsGrantId},${masterQcCase.id},${legalCase.id},
          ${JSON.stringify([masterAsset.asset_version_id,posterAsset.asset_version_id])}::jsonb,
          ${JSON.stringify({
            manifestVersion: 1,
            destination: "CRAYONS_LOOP",
            titleId: title.id,
            loopTitleId,
            rightsGrantId: preflight.rightsGrantId,
            titleLicenseId: activeLicense.id,
            assetVersionIds: [masterAsset.asset_version_id, posterAsset.asset_version_id],
            territories: data.territories,
            languages: data.languages,
            exploitationModels: data.exploitationModels,
            windowStart: data.windowStart,
            windowEnd: data.windowEnd,
            slug: title.slug,
            title: title.name,
            language: title.language,
            qcCaseIds: [masterQcCase.id, posterQcCase.id],
            assets: [
              { role: "MASTER", assetVersionId: masterAsset.asset_version_id, version: masterAsset.version, sha256: masterAsset.checksum_sha256, byteSize: Number(masterAsset.byte_size), qcCaseId: masterQcCase.id },
              { role: "POSTER", assetVersionId: posterAsset.asset_version_id, version: posterAsset.version, sha256: posterAsset.checksum_sha256, byteSize: Number(posterAsset.byte_size), qcCaseId: posterQcCase.id },
            ],
          })}::jsonb,
          ${JSON.stringify({accessTier:data.accessTier,commercialTerms:preflight.commercialTerms || null})}::jsonb,
          'AUTHORIZED',${actor.userId},now(),'REVENUE_SHARE',${activeLicense.exclusivity},${distributorShare}
        ) returning id`;
      if (!destinationPackage?.id) throw new Error("Authorized Loop destination package was not created.");
      // Title licence approval remains distinct from each destination authorization.
      const [owner] = await sql<{ owner_user_id: string }>`select owner_user_id from bridge_titles where id=${title.id}`;
      await sql`insert into bridge_notifications(
        event_key,recipient_user_id,category,title,message,target_path,source_type,source_id
      ) values (
        ${`title-license:${activeLicense.id}:destination:CRAYONS_LOOP:authorized:v1`},${owner.owner_user_id},'LICENSING',
        ${`Your title is licensed to Crayons Loop: ${title.name}`},
        ${`Bridge authorized Crayons Loop. Digital TVOD, ${activeLicense.exclusivity.toLowerCase().replaceAll("_", " ")}, ${ownerShare}% rights-holder share / ${distributorShare}% Loop commission, ${data.territories.join(", ")}, ${data.languages.join(", ")}; valid ${data.windowStart} to ${data.windowEnd}.`},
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
