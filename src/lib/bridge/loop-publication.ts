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
  if (title.status === "DRAFT") {
    reasons.push("Draft titles are excluded from distribution preflight and cannot be authorized for Loop.");
  }
  if (!rightsRequest || !rightsRequest.windowStart || !rightsRequest.windowEnd ||
      rightsRequest.territories.length !== 1 || rightsRequest.territories[0] !== "WORLDWIDE" ||
      rightsRequest.exploitationModels.length !== 1 || rightsRequest.exploitationModels[0] !== "TVOD") {
    reasons.push("Loop requires WORLDWIDE TVOD with explicit start and end dates.");
  }


  // 1. QC & Master verification
  if (!title.master_key) {
    reasons.push("Technical QC master video asset is missing.");
  }

  // Lifecycle status is not publication authorization. DRAFT is explicitly blocked;
  // every other title still needs an active covering grant, approved legal/QC,
  // complete release certifications, and an owner-consented active title licence.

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

  const activeTitleLicenses = rightsGrantId && rightsRequest?.windowStart && rightsRequest?.windowEnd
    ? await sql<{
        id: string;
        rights_grant_id: string;
        effective_at: string | Date;
        expires_at: string | Date;
        revenue_share_percent: number | string;
        agreement_version: string;
        scope: string;
        exclusivity: string;
      }>`select id,rights_grant_id,effective_at,expires_at,revenue_share_percent,agreement_version,scope,exclusivity
        from bridge_title_licenses
        where title_id=${titleId} and rights_grant_id=${rightsGrantId}
          and status in ('APPROVED','AUTHORIZED')
          and effective_at <= now() and expires_at > now()
        order by approved_at desc limit 1`
    : [];
  const activeTitleLicense = activeTitleLicenses[0] ?? null;
  if (!activeTitleLicense) {
    reasons.push("An owner-consented, Bridge-approved active title licence matching the rights grant is required.");
  } else if (
    !rightsRequest ||
    iso(activeTitleLicense.effective_at) !== iso(rightsRequest.windowStart ? new Date(rightsRequest.windowStart) : null) ||
    iso(activeTitleLicense.expires_at) !== iso(rightsRequest.windowEnd ? new Date(rightsRequest.windowEnd) : null)
  ) {
    reasons.push("The requested publication window must exactly match the active owner-approved title licence.");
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
  const hasRevenueShare =
    typeof commercialTerms?.rightsOwnerSharePct === "number" &&
    typeof commercialTerms?.distributorSharePct === "number" &&
    Math.abs(commercialTerms.rightsOwnerSharePct + commercialTerms.distributorSharePct - 100) < 0.0001;
  if (
    !commercialTerms ||
    commercialTerms.exploitationModel !== "TVOD" ||
    !commercialTerms.agreementVersion?.trim() ||
    !hasRevenueShare ||
    !activeTitleLicense ||
    activeTitleLicense.scope !== "DIGITAL_DISTRIBUTION" ||
    activeTitleLicense.exclusivity !== "NON_EXCLUSIVE" ||
    Number(activeTitleLicense.revenue_share_percent) !== commercialTerms.rightsOwnerSharePct ||
    commercialTerms.distributorSharePct !== 100 - Number(activeTitleLicense.revenue_share_percent) ||
    activeTitleLicense.agreement_version !== commercialTerms.agreementVersion
  ) {
    reasons.push("Title-specific approved TVOD commercial terms and agreement version are required.");
  }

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
      qc_approved: boolean;
      qc_case_id: string | null;
      qc_reviewed_at: string | Date | null;
      legal_cases: Array<{ id: string; grantId: string | null }> | null;
      gate_evidence: Record<string, { decision?: string; at?: string }> | null;
      ott_preparation_status: string | null;
      packaging_status: string | null;
      curation_status: string | null;
      delivery_status: string | null;
      active_title_license_id: string | null;
      active_title_license_grant_id: string | null;
      active_title_license_start: string | Date | null;
      active_title_license_end: string | Date | null;
      active_title_license_revenue_share_percent: number | string | null;
      active_title_license_agreement_version: string | null;
      active_title_license_scope: string | null;
      active_title_license_exclusivity: string | null;
    }>`
      select b.id, b.slug, b.name, b.status, b.language, b.master_key, b.poster_key,
             b.synopsis, b.year, b.runtime_minutes,
             p.loop_title_id, p.authorization_status, p.window_start, p.window_end,
             active_license.id as active_title_license_id,
             active_license.rights_grant_id as active_title_license_grant_id,
             active_license.effective_at as active_title_license_start,
             active_license.expires_at as active_title_license_end,
             active_license.revenue_share_percent as active_title_license_revenue_share_percent,
             active_license.agreement_version as active_title_license_agreement_version,
             active_license.scope as active_title_license_scope,
             active_license.exclusivity as active_title_license_exclusivity,
             p.territories, p.languages, p.exploitation_models,
             l.status as loop_status, l.listed, l.published, l.playback_path,
             exists(
               select 1 from bridge_qc_cases q
               where q.title_id=b.id and q.status='PASSED'
                 and q.reviewer_findings->0->>'masterKey'=b.master_key
                 and q.reviewer_findings->0->>'posterKey'=b.poster_key
             ) as qc_approved,
             (select q.id from bridge_qc_cases q
               where q.title_id=b.id and q.status='PASSED'
                 and q.reviewer_findings->0->>'masterKey'=b.master_key
                 and q.reviewer_findings->0->>'posterKey'=b.poster_key
               order by q.created_at desc limit 1) as qc_case_id,
             (select q.reviewed_at from bridge_qc_cases q
               where q.title_id=b.id and q.status='PASSED'
                 and q.reviewer_findings->0->>'masterKey'=b.master_key
                 and q.reviewer_findings->0->>'posterKey'=b.poster_key
               order by q.created_at desc limit 1) as qc_reviewed_at,
             coalesce((
               select jsonb_agg(jsonb_build_object('id',lc.id,'grantId',lc.evidence->0->>'grantId'))
               from bridge_legal_cases lc
               where lc.title_id=b.id and lc.status='APPROVED'
             ), '[]'::jsonb) as legal_cases,
             g.evidence as gate_evidence,
             g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status
      from bridge_titles b
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      left join bridge_title_gate_certifications g on g.title_id = b.id
      left join lateral (
        select tl.id, tl.rights_grant_id, tl.effective_at, tl.expires_at,
               tl.revenue_share_percent, tl.agreement_version, tl.scope, tl.exclusivity
        from bridge_title_licenses tl
        where tl.title_id=b.id and tl.status in ('APPROVED','AUTHORIZED')
          and tl.effective_at <= now() and tl.expires_at > now()
        order by tl.approved_at desc limit 1
      ) active_license on true
      where b.status <> 'DRAFT'
      order by b.updated_at desc
      limit 200
    `;

    const grants = await sql<BridgeRightsGrant & { title_id: string; evidence: Array<{ commercialTerms?: CommercialTermsSummary }> | null }>`
      select id, title_id, status, territories, languages, media, window_start, window_end, exclusivity, evidence
      from bridge_rights_grants where status = 'VALID'
    `;

    return {
      titles: rows.map((r) => {
        const titleGrants = grants.filter((grant) => grant.title_id === r.id);
        // Prefer the grant explicitly attached to the active title licence when
        // more than one VALID grant covers the same publication request.
        const prioritizedTitleGrants = [...titleGrants].sort(
          (left, right) =>
            Number(right.id === r.active_title_license_grant_id) -
            Number(left.id === r.active_title_license_grant_id),
        );
        const coveringGrant = r.loop_title_id
          ? findCoveringRightsGrant(prioritizedTitleGrants, {
              destination: "CRAYONS_LOOP",
              territories: r.territories || [],
              languages: r.languages || [],
              exploitationModels: r.exploitation_models || [],
              windowStart: iso(r.window_start),
              windowEnd: iso(r.window_end),
            })
          : prioritizedTitleGrants.find((grant) =>
              Boolean(grant.window_start && grant.window_end) &&
              Boolean(findCoveringRightsGrant([grant], {
                destination: "CRAYONS_LOOP",
                territories: ["WORLDWIDE"],
                languages: [r.language],
                exploitationModels: ["TVOD"],
                windowStart: iso(grant.window_start),
                windowEnd: iso(grant.window_end),
              })),
            ) ?? null;
        const legalCases = Array.isArray(r.legal_cases) ? r.legal_cases : [];
        // Never attach legal/commercial evidence from an unrelated fallback grant.
        const evidenceGrant = coveringGrant;
        const legalCase = evidenceGrant
          ? legalCases.find((legal) => legal.grantId === evidenceGrant.id) ?? null
          : null;
        const legalApproved = Boolean(legalCase);
        const commercialTerms = grants.find((grant) => grant.id === evidenceGrant?.id)?.evidence?.[0]?.commercialTerms;
        const hasRevenueShare =
          typeof commercialTerms?.rightsOwnerSharePct === "number" &&
          typeof commercialTerms?.distributorSharePct === "number" &&
          Math.abs(commercialTerms.rightsOwnerSharePct + commercialTerms.distributorSharePct - 100) < 0.0001;
        const licenseTermsMatch =
          Boolean(r.active_title_license_id) &&
          r.active_title_license_scope === "DIGITAL_DISTRIBUTION" &&
          r.active_title_license_exclusivity === "NON_EXCLUSIVE" &&
          Number(r.active_title_license_revenue_share_percent) === commercialTerms?.rightsOwnerSharePct &&
          commercialTerms?.distributorSharePct === 100 - Number(r.active_title_license_revenue_share_percent) &&
          r.active_title_license_agreement_version === commercialTerms?.agreementVersion;
        const commercialTermsValid =
          commercialTerms?.exploitationModel === "TVOD" &&
          Boolean(commercialTerms.agreementVersion?.trim()) &&
          hasRevenueShare &&
          licenseTermsMatch;
        const gatesReady =
          r.ott_preparation_status === "READY" &&
          r.packaging_status === "COMPLETE" &&
          r.curation_status === "APPROVED" &&
          r.delivery_status === "READY";
        const readinessWindowStart = iso(r.window_start) || iso(coveringGrant?.window_start ?? null);
        const readinessWindowEnd = iso(r.window_end) || iso(coveringGrant?.window_end ?? null);
        const publicationWindowEnded = Boolean(
          readinessWindowEnd && new Date(readinessWindowEnd).getTime() <= Date.now(),
        );
        const publicationWindowOpen = Boolean(
          readinessWindowStart && readinessWindowEnd &&
          new Date(readinessWindowStart).getTime() <= Date.now() &&
          new Date(readinessWindowEnd).getTime() > Date.now(),
        );
        const licenseWindowMatches = Boolean(
          coveringGrant &&
          iso(r.active_title_license_start) === iso(coveringGrant.window_start) &&
          iso(r.active_title_license_end) === iso(coveringGrant.window_end),
        );
        const hasActiveTitleLicense = Boolean(
          r.active_title_license_id &&
          coveringGrant &&
          r.active_title_license_grant_id === coveringGrant.id &&
          licenseWindowMatches,
        );
        const effectiveAuthorizationStatus =
          publicationWindowEnded && ["AUTHORIZED", "LIVE"].includes((r.authorization_status || "").toUpperCase())
            ? "EXPIRED"
            : (r.authorization_status?.toUpperCase() || "PENDING");
        const isReady =
          Boolean(coveringGrant) &&
          publicationWindowOpen &&
          legalApproved &&
          commercialTermsValid &&
          Boolean(r.qc_approved) &&
          gatesReady &&
          hasActiveTitleLicense &&
          r.status !== "DRAFT" &&
          Boolean(r.master_key) &&
          Boolean(r.poster_key);

        const blockers: string[] = [];
        if (!coveringGrant)
          blockers.push("A matching rights grant and explicit publication dimensions are required");
        if (!publicationWindowOpen)
          blockers.push(publicationWindowEnded ? "The Loop publication window has expired" : "An active Loop publication window is required");
        if (!r.qc_approved) blockers.push("QC approval for the current master and artwork is required");
        if (!legalApproved) blockers.push("Legal approval must reference the active rights grant");
        if (!commercialTermsValid) blockers.push("Title-specific TVOD commercial terms must match the active approved title licence");
        if (!hasActiveTitleLicense) blockers.push("An owner-consented, Bridge-approved active title licence is required");
        if (r.ott_preparation_status !== "READY") blockers.push("OTT preparation is not certified READY");
        if (r.packaging_status !== "COMPLETE") blockers.push("Consumer packaging is not certified COMPLETE");
        if (r.curation_status !== "APPROVED") blockers.push("Editorial curation is not APPROVED");
        if (r.delivery_status !== "READY") blockers.push("Final delivery is not certified READY");
        if (r.status === "DRAFT") {
          blockers.push("Draft titles are excluded from distribution and Loop authorization");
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
          ready: isReady,
          blockers,
          evidence: {
            rights: {
              status: evidenceGrant ? evidenceGrant.status : "MISSING",
              grantId: evidenceGrant?.id ?? null,
              coversLoopRequest: Boolean(coveringGrant),
              territories: Array.isArray(evidenceGrant?.territories) ? evidenceGrant.territories : [],
              languages: Array.isArray(evidenceGrant?.languages) ? evidenceGrant.languages : [],
              media: Array.isArray(evidenceGrant?.media) ? evidenceGrant.media : [],
              windowStart: iso(evidenceGrant?.window_start ?? null),
              windowEnd: iso(evidenceGrant?.window_end ?? null),
            },
            titleLicense: {
              status: hasActiveTitleLicense ? "APPROVED_ACTIVE" : "MISSING",
              licenseId: r.active_title_license_id,
            },
            legal: {
              status: legalApproved ? "APPROVED" : "PENDING",
              caseId: legalCase?.id ?? null,
              grantId: evidenceGrant?.id ?? null,
            },
            qc: {
              status: r.qc_approved ? "PASSED" : "PENDING",
              caseId: r.qc_case_id,
              reviewedAt: iso(r.qc_reviewed_at),
            },
            packaging: {
              status: r.packaging_status ?? "NOT_RECORDED",
              recordedAt: r.gate_evidence?.PACKAGING?.at ?? null,
            },
            delivery: {
              status: r.delivery_status ?? "NOT_RECORDED",
              recordedAt: r.gate_evidence?.DELIVERY?.at ?? null,
            },
          },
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
      const [lockedTitle] = await sql<{ id: string; status: string }>`select id,status from bridge_titles where id=${data.bridgeTitleId} for update`;
      if (!lockedTitle) throw new Error("Title record does not exist in Crayons Bridge.");
      if (lockedTitle.status === "DRAFT") throw new Error("Draft titles cannot be authorized for Loop.");
      const [existingPublication] = await sql<{ authorization_status: string; revoked_at: string | Date | null }>`
        select authorization_status,revoked_at from bridge_loop_publications
        where bridge_title_id=${data.bridgeTitleId} limit 1 for update
      `;
      if (existingPublication &&
          (existingPublication.revoked_at || existingPublication.authorization_status.toLowerCase() === "revoked")) {
        throw new Error("Revoked publication authorization is immutable; a separate approved reauthorization workflow is required.");
      }
      const [activeLicense] = await sql<{
        id: string; rights_grant_id: string; status: string; effective_at: string | Date;
        expires_at: string | Date; owner_user_id: string; revenue_share_percent: number | string;
        agreement_version: string; scope: string; exclusivity: string;
      }>`select id,rights_grant_id,status,effective_at,expires_at,owner_user_id,
               revenue_share_percent,agreement_version,scope,exclusivity
        from bridge_title_licenses
        where title_id=${data.bridgeTitleId} and status in ('APPROVED','AUTHORIZED')
          and effective_at <= now() and expires_at > now()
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
      const approvedTerms = preflight.commercialTerms;
      if (
        !approvedTerms ||
        activeLicense.scope !== "DIGITAL_DISTRIBUTION" ||
        activeLicense.exclusivity !== "NON_EXCLUSIVE" ||
        Number(activeLicense.revenue_share_percent) !== approvedTerms.rightsOwnerSharePct ||
        approvedTerms.distributorSharePct !== 100 - Number(activeLicense.revenue_share_percent) ||
        activeLicense.agreement_version !== approvedTerms.agreementVersion
      ) {
        throw new Error("The active title licence commercial terms do not match the approved rights-grant agreement snapshot.");
      }
      const title = preflight.title;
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
          updated_at, rights_grant_id
        ) values (
          ${randomUUID()}, ${title.id}, ${loopTitleId}, 'authorized', ${data.territories}, ${data.languages},
          ${data.exploitationModels}, ${data.windowStart}, ${data.windowEnd},
          ${actor.userId}, now(),
          ${JSON.stringify({
            destination: "CRAYONS_LOOP", commercialTerms: preflight.commercialTerms || null,
            authorizedOperator: actor.userId, rightsGrantId: preflight.rightsGrantId,
            titleLicenseId: activeLicense.id, authorizationVersion: 1,
          })}::jsonb,
          now(), ${preflight.rightsGrantId}
        )
        on conflict (bridge_title_id) do update set
          loop_title_id=excluded.loop_title_id,authorization_status='authorized',
          territories=excluded.territories,languages=excluded.languages,
          exploitation_models=excluded.exploitation_models,window_start=excluded.window_start,
          window_end=excluded.window_end,approved_by=excluded.approved_by,approved_at=now(),
          revoked_at=null,metadata=excluded.metadata,rights_grant_id=excluded.rights_grant_id,updated_at=now()
      `;
      await sql`insert into bridge_title_license_destinations(
        license_id,title_id,destination,status,authorized_by,authorized_at,metadata
      ) values (
        ${activeLicense.id},${title.id},'CRAYONS_LOOP','AUTHORIZED',${actor.userId},now(),
        ${JSON.stringify({loopTitleId,rightsGrantId:preflight.rightsGrantId,authorizationVersion:1})}::jsonb
      ) on conflict (license_id,destination) do update set
        status='AUTHORIZED',authorization_version=bridge_title_license_destinations.authorization_version+1,
        authorized_by=excluded.authorized_by,authorized_at=now(),revoked_at=null,metadata=excluded.metadata,updated_at=now()`;
      // Title licence approval remains distinct from each destination authorization.
      const [owner] = await sql<{ owner_user_id: string }>`select owner_user_id from bridge_titles where id=${title.id}`;
      await sql`insert into bridge_notifications(
        event_key,recipient_user_id,category,title,message,target_path,source_type,source_id
      ) values (
        ${`title-license:${activeLicense.id}:destination:CRAYONS_LOOP:authorized:v1`},${owner.owner_user_id},'LICENSING',
        ${`Your title is licensed to Crayons Loop: ${title.name}`},
${`Bridge authorized Crayons Loop under the approved title-specific TVOD commercial terms, worldwide, ${data.languages.join(", ")}; valid ${data.windowStart} to ${data.windowEnd}.`},
        ${`/title/${title.id}?tab=licensing`},'bridge_title',${title.id}
      ) on conflict(event_key) do nothing`;
      await writeAudit({
        actorUserId: actor.userId, action: "distribution.authorize_loop",
        entityType: "bridge_title", entityId: title.id,
        metadata: { destination:"CRAYONS_LOOP",loopTitleId,rightsGrantId:preflight.rightsGrantId,
          titleLicenseId:activeLicense.id,territories:data.territories,languages:data.languages,
          exploitationModels:data.exploitationModels,windowStart:data.windowStart,windowEnd:data.windowEnd },
      },sql);
      return {ok:true,loopTitleId,status:"AUTHORIZED" as const};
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
      const pubs = await sql<{ loop_title_id: string; authorization_status: string; revoked_at: string | Date | null }>`
      select loop_title_id, authorization_status, revoked_at from bridge_loop_publications
      where bridge_title_id = ${data.bridgeTitleId} limit 1 for update
    `;
      if (!pubs[0]) throw new Error("Distribution record not found");
      if (pubs[0].revoked_at || pubs[0].authorization_status.toLowerCase() === "revoked") {
        throw new Error("A revoked publication must remain revoked.");
      }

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
