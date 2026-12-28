import { randomUUID } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { loopStageType } from "@/lib/bridge/loop-lanes";
import { assertPermission, sharesStudioOrganization } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { isObviousTestTitle } from "./test-title";
import { assertPublicationCanExtend, findCoveringRightsGrant, type BridgeRightsGrant } from "./rights-coverage";
import { buildPublishChecklist } from "./publish-gates";
import { deriveReleaseGates } from "./release-gates";
import { testTitleRoutingBlock } from "./test-title";
import {
  assetMatchesTitlePointer,
  assetObjectKey,
  isPublicTrailerAsset,
  isPublishableAsset,
  isReferencedArchivedAsset,
  needsLiveOciVerification,
  publishObjectKey,
} from "./asset-provenance";

/** Fixed Loop TVOD terms: ₹99 per 48-hour rental (agreement template). */
export const LOOP_TVOD_RENTAL_PRICE_INR = 99;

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
  exploitationModels?: string[];
  agreementVersion?: string;
};

/**
 * Founder decision 2026-12-26: Include in plan is removed from Bridge.
 * Every Loop film is TVOD-only at ₹99 rent (after the Loop plan/trailer
 * gate). A Loop subscription never unlocks the full film by itself, and
 * legacy SVOD metadata on a grant/publication is ignored for access and
 * output. Existing subscription/rental entitlement records are preserved
 * untouched; signed agreements and rights-grant data are not altered.
 * LOOP_PLAN_ADDENDUM_VERSION stays only so a legacy signed addendum's
 * commercial terms still validate as covering TVOD.
 */
export const LOOP_PLAN_ADDENDUM_VERSION = "loop-tvod-svod-plan-addendum-v1";
export function loopExploitationModels(models: readonly string[] | null | undefined): string[] {
  const set = new Set((models || []).map((m) => String(m).trim().toUpperCase()).filter(Boolean));
  return set.has("TVOD") ? ["TVOD"] : [];
}
export function isIncludedWithPlan(_models?: readonly string[] | null): boolean {
  return false;
}
export function commercialTermsCoverLoop(terms: CommercialTermsSummary | null | undefined, models: readonly string[]): boolean {
  if (!terms || terms.rightsOwnerSharePct !== 80 || terms.distributorSharePct !== 20) return false;
  const wanted = loopExploitationModels(models);
  if (!wanted.includes("TVOD")) return false;
  const granted = loopExploitationModels(terms.exploitationModels?.length ? terms.exploitationModels : [terms.exploitationModel || ""]);
  if (!wanted.every((m) => granted.includes(m))) return false;
  return terms.agreementVersion === "jananam-digital-nonexclusive-tvod-80-20-v1" ||
    terms.agreementVersion === LOOP_PLAN_ADDENDUM_VERSION;
}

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
  const testBlock = testTitleRoutingBlock(title.name);
  if (testBlock) reasons.push(testBlock);
  const requestedModels = rightsRequest ? loopExploitationModels(rightsRequest.exploitationModels) : [];
  if (!rightsRequest || !rightsRequest.windowStart || !rightsRequest.windowEnd ||
      rightsRequest.territories.length!==1 || rightsRequest.territories[0]!=="WORLDWIDE" ||
      !requestedModels.includes("TVOD") ||
      rightsRequest.exploitationModels.length !== requestedModels.length)
    reasons.push("Loop requires WORLDWIDE TVOD only (₹99 rent; no plan inclusion) with explicit start and end dates.");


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
  if (!commercialTermsCoverLoop(commercialTerms, requestedModels.length ? requestedModels : ["TVOD"]))
    reasons.push("Approved Loop licence must allocate 80% to the rights holder and 20% to Crayons Loop for TVOD.");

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
      legal_approved: boolean;
      artwork_verified: boolean;
      legal_grant_ids: string[] | null;
      ott_preparation_status: string | null;
      packaging_status: string | null;
      curation_status: string | null;
      delivery_status: string | null;
    }>`
      select b.id, b.slug, b.name, b.status, b.language, b.master_key, b.poster_key,
             b.synopsis, b.year, b.runtime_minutes,
             p.loop_title_id, p.authorization_status, p.window_start, p.window_end,
             p.territories, p.languages, p.exploitation_models,
             l.status as loop_status, l.listed, l.published, l.playback_path,
             exists(
               select 1 from bridge_qc_cases q
               where q.title_id=b.id and q.status='PASSED'
                 and q.reviewer_findings->0->>'masterKey'=b.master_key
                 and q.reviewer_findings->0->>'posterKey'=b.poster_key
             ) as qc_approved,
             exists(
               select 1 from bridge_legal_cases lc2
               where lc2.title_id=b.id and lc2.status='APPROVED'
             ) as legal_approved,
             exists(
               select 1 from bridge_assets a
               where a.title_id=b.id
                 and a.kind in ('poster','poster_vertical')
                 -- The asset must back the exact title poster pointer.
                 and (
                   a.s3_key=b.poster_key
                   or a.verified_object_key=b.poster_key
                   or a.s3_key || '.verified/' || a.id::text = b.poster_key
                 )
                 and coalesce(a.byte_size,0) > 0
                 and coalesce(upper(a.storage_business_state),'ACTIVE') in ('ACTIVE','STREAMING','COMMERCIAL','DELIVERY')
                 and coalesce(upper(a.restore_state),'READY') in ('READY','AVAILABLE')
                 and not coalesce(a.legal_hold,false)
                 and not coalesce(a.commercial_hold,false)
                 -- DIT-mirrored OCI assets carry full provenance columns.
                 -- Sealed owner/internal uploads are OCI-verified at upload
                 -- and intentionally do not have DIT provenance columns.
                 and (
                   (
                     a.storage_provider='OCI'
                     and nullif(trim(a.storage_bucket),'') is not null
                     and nullif(trim(a.verified_object_key),'') is not null
                     and a.storage_verified_at is not null
                     and a.checksum_sha256 ~ '^[a-f0-9]{64}
             coalesce((
               select jsonb_agg(lc.evidence->0->>'grantId')
               from bridge_legal_cases lc
               where lc.title_id=b.id and lc.status='APPROVED'
             ), '[]'::jsonb) as legal_grant_ids,
             g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status
      from bridge_titles b
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      left join bridge_title_gate_certifications g on g.title_id = b.id
      order by b.updated_at desc
      limit 200
    `;

    const grants = await sql<BridgeRightsGrant & { title_id: string; evidence: Array<{ commercialTerms?: CommercialTermsSummary }> | null }>`
      select id, title_id, status, territories, languages, media, window_start, window_end, exclusivity, evidence
      from bridge_rights_grants where status = 'VALID'
    `;

    // authorizeLoopPublication also requires an approved, owner-accepted,
    // currently active title licence matching the grant. Readiness must
    // include it, or a VALID grant without a licence would look ready
    // and then fail authorization.
    const activeLicences = await sql<{ title_id: string; rights_grant_id: string }>`
      select title_id, rights_grant_id from bridge_title_licenses
      where status in ('APPROVED','AUTHORIZED')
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
    `;

    // Read-only owner-acceptance signal for the separate release-gate
    // display. Matches the licence_accepted predicate used below
    // (status OWNER_ACCEPTED/APPROVED/AUTHORIZED), plus a recorded
    // owner_accepted_at. Owner acceptance is NOT legal approval and
    // does not affect readiness, blockers or authorization.
    const ownerAcceptedLicences = await sql<{ title_id: string }>`
      select distinct title_id from bridge_title_licenses
      where owner_accepted_at is not null
         or status in ('OWNER_ACCEPTED','APPROVED','AUTHORIZED')
    `;

    return {
      titles: rows.map((r) => {
        const titleGrants = grants.filter((grant) => grant.title_id === r.id);
        // Pre-publication there is no publication row yet, so derive the
        // candidate exactly as runLoopPublicationPreflight does: a VALID
        // grant covering WORLDWIDE TVOD in the title's original language
        // over its own explicit window. Without this, readiness always
        // reported false rights/legal/window blockers for unpublished
        // films, even with a VALID grant + legal approval on file.
        const candidateGrant = r.loop_title_id
          ? null
          : titleGrants.find((grant) =>
              grant.window_start && grant.window_end &&
              findCoveringRightsGrant([grant], {
                destination: "CRAYONS_LOOP",
                territories: ["WORLDWIDE"],
                languages: [r.language],
                exploitationModels: ["TVOD"],
                windowStart: iso(grant.window_start),
                windowEnd: iso(grant.window_end),
              }),
            ) ?? null;
        const coveringGrant = r.loop_title_id
          ? findCoveringRightsGrant(titleGrants, {
              destination: "CRAYONS_LOOP",
              territories: r.territories || [],
              languages: r.languages || [],
              exploitationModels: loopExploitationModels(r.exploitation_models).length
                ? loopExploitationModels(r.exploitation_models)
                : ["TVOD"],
              windowStart: iso(r.window_start),
              windowEnd: iso(r.window_end),
            })
          : candidateGrant;
        const legalGrantIds = Array.isArray(r.legal_grant_ids) ? r.legal_grant_ids : [];
        const legalApproved = Boolean(coveringGrant && legalGrantIds.includes(coveringGrant.id));
        const commercialTerms = grants.find((grant) => grant.id === coveringGrant?.id)?.evidence?.[0]?.commercialTerms;
        const commercialTermsValid = commercialTermsCoverLoop(
          commercialTerms,
          loopExploitationModels(r.exploitation_models).length ? loopExploitationModels(r.exploitation_models) : ["TVOD"],
        );
        const gatesReady =
          r.ott_preparation_status === "READY" &&
          r.packaging_status === "COMPLETE" &&
          r.curation_status === "APPROVED" &&
          r.delivery_status === "READY";
        const publicationWindowEnded = Boolean(
          r.window_end && new Date(r.window_end).getTime() <= Date.now(),
        );
        const windowStart = r.loop_title_id ? r.window_start : candidateGrant?.window_start;
        const windowEnd = r.loop_title_id ? r.window_end : candidateGrant?.window_end;
        const publicationWindowOpen = Boolean(
          windowStart && windowEnd &&
          new Date(windowStart).getTime() <= Date.now() &&
          new Date(windowEnd).getTime() > Date.now(),
        );
        const effectiveAuthorizationStatus =
          publicationWindowEnded && ["AUTHORIZED", "LIVE"].includes((r.authorization_status || "").toUpperCase())
            ? "EXPIRED"
            : (r.authorization_status?.toUpperCase() || "PENDING");
        const testTitle = isObviousTestTitle(r.name);
        const licenceActive = Boolean(
          coveringGrant &&
          activeLicences.some((licence) => licence.title_id === r.id && licence.rights_grant_id === coveringGrant.id),
        );
        const isReady =
          !testTitle &&
          Boolean(coveringGrant) &&
          licenceActive &&
          publicationWindowOpen &&
          legalApproved &&
          commercialTermsValid &&
          Boolean(r.qc_approved) &&
          gatesReady &&
          [
            "LICENSING_READY",
            "LIVE_FOR_BUYERS",
            "IN_NEGOTIATION",
            "LICENSED",
            "DELIVERED",
          ].includes(r.status) &&
          Boolean(r.master_key) &&
          Boolean(r.poster_key);

        const blockers: string[] = [];
        if (testTitle) blockers.push("Test/internal title — excluded from Loop, Buyers and Investors routing");
        if (!coveringGrant)
          blockers.push("A matching rights grant and explicit publication dimensions are required");
        if (!licenceActive)
          blockers.push("No Bridge-approved owner-consented title licence is active for this grant");
        if (!publicationWindowOpen)
          blockers.push(publicationWindowEnded ? "The Loop publication window has expired" : "An active Loop publication window is required");
        if (!r.qc_approved) blockers.push("QC approval for the current master and artwork is required");
        if (!legalApproved) blockers.push("Legal approval must reference the active rights grant");
        if (!commercialTermsValid) blockers.push("Loop requires 80% rights holder / 20% Loop and recorded TVOD");
        if (r.ott_preparation_status !== "READY") blockers.push("OTT preparation is not certified READY");
        if (r.packaging_status !== "COMPLETE") blockers.push("Consumer packaging is not certified COMPLETE");
        if (r.curation_status !== "APPROVED") blockers.push("Editorial curation is not APPROVED");
        if (r.delivery_status !== "READY") blockers.push("Final delivery is not certified READY");
        if (
          ![
            "LICENSING_READY",
            "LIVE_FOR_BUYERS",
            "IN_NEGOTIATION",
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
          // Read-only Publishing metadata preview signals. No object
          // key, bucket or checksum is exposed to the client.
          metadataVerified: Boolean(r.qc_approved && r.legal_approved),
          artworkVerified: Boolean(r.artwork_verified),
          // Separate release gates, derived only from values already
          // computed above. Display-only: isReady/blockers and backend
          // publication authorization are unchanged.
          gates: deriveReleaseGates({
            ownerAccepted: ownerAcceptedLicences.some((licence) => licence.title_id === r.id),
            legalApproved,
            rightsGrantValid: Boolean(coveringGrant),
            artworkProvenanceVerified: Boolean(r.artwork_verified),
            qcApproved: Boolean(r.qc_approved),
            published: Boolean(r.published) && !publicationWindowEnded,
            playbackPath: r.playback_path,
          }),
          ready: isReady,
          testTitle,
          blockers,
          publication: r.loop_title_id
            ? {
                destination: "CRAYONS_LOOP" as const,
                loopTitleId: r.loop_title_id,
                authorizationStatus: effectiveAuthorizationStatus as DistributionAuthorizationStatus,
                territories: r.territories || ["IN"],
                languages: r.languages || [r.language],
                exploitationModels: ["TVOD"],
                includedWithPlan: false,
                tvodRentalPriceInr: LOOP_TVOD_RENTAL_PRICE_INR,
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
    const exploitationModels = loopExploitationModels(data.exploitationModels);
    if (data.accessTier !== "TVOD" || !exploitationModels.includes("TVOD") ||
        exploitationModels.length !== data.exploitationModels.length) {
      throw new Error("Consumer access must be TVOD only (₹99 rent). Include in plan / SVOD plan inclusion is removed.");
    }
    const includedWithPlan = false;
    return (await getSql()).transaction(async (sql) => {
      const [lockedTitle] = await sql<{ name: string }>`select name from bridge_titles where id=${data.bridgeTitleId} for update`;
      if (!lockedTitle) throw new Error("Title not found");
      if (isObviousTestTitle(lockedTitle.name)) throw new Error("Test/internal titles cannot be routed to Loop, Buyers or Investors");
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
        exploitationModels,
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
        asset_version_id: string; kind: string; s3_key: string | null; verified_object_key: string | null;
        storage_provider: string | null; storage_bucket: string | null;
        storage_verified_at: string | Date | null; checksum_sha256: string | null;
        byte_size: number | string | null; storage_business_state: string;
        restore_state: string; legal_hold: boolean; commercial_hold: boolean;
        archived_at: string | Date | null;
      }>`select id as asset_version_id,kind,s3_key,verified_object_key,storage_provider,storage_bucket,
          storage_verified_at,checksum_sha256,byte_size,storage_business_state,restore_state,
          legal_hold,commercial_hold,
          (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
        from bridge_assets
        where title_id=${title.id}
          and (
            (kind='master' and (s3_key=${title.master_key} or verified_object_key=${title.master_key}
              or s3_key || '.verified/' || id::text = ${title.master_key}))
            or
            (kind in ('poster','poster_vertical') and (s3_key=${title.poster_key} or verified_object_key=${title.poster_key}
              or s3_key || '.verified/' || id::text = ${title.poster_key}))
          )
        order by (to_jsonb(bridge_assets)->>'archived_at') is not null, created_at desc`;
      // First publishable row backing each title pointer (exact, DIT, or
      // sealed-pointer-over-source-key). Duplicate rows must not shadow the
      // usable one; a referenced row duplicate cleanup archived is the
      // fallback and is restored below after live OCI verification.
      const pickAsset = (kinds: string[], pointer: string | null) => {
        const rows = assetRows.filter(
          (asset) => kinds.includes(asset.kind) && assetMatchesTitlePointer(asset, pointer),
        );
        return (
          rows.find((asset) => !asset.archived_at && isPublishableAsset(asset)) ??
          rows.find((asset) => isReferencedArchivedAsset(asset, pointer)) ??
          rows[0]
        );
      };
      const masterAsset = pickAsset(["master"], title.master_key);
      const posterAsset = pickAsset(["poster", "poster_vertical"], title.poster_key);
      // DIT-mirrored provenance is already OCI-verified. Sealed uploads and
      // legacy catalogue assets have no DIT columns, so verify the exact
      // pointer object live in OCI (HeadObject, exact byte size, ETag)
      // before authorising instead of blocking publish on missing columns.
      const verifyPublishAsset = async (
        asset: typeof assetRows[number] | undefined,
        label: string,
        pointer: string | null,
      ) => {
        const referencedArchived = isReferencedArchivedAsset(asset, pointer);
        if (!asset?.asset_version_id || (!isPublishableAsset(asset) && !referencedArchived)) {
          throw new Error(
            `Loop package requires a verified ${label} asset. Re-upload the ${label} in Prepare so Bridge can verify it in storage.`,
          );
        }
        if (!referencedArchived && !needsLiveOciVerification(asset)) return;
        const objectKey = publishObjectKey(asset, pointer);
        try {
          const { verifyObject } = await import("./oci-object-storage.server");
          const head = await verifyObject(objectKey!, null, asset.storage_bucket || undefined);
          if (!head.etag || head.byteSize !== Number(asset.byte_size)) {
            throw new Error("size or ETag mismatch");
          }
        } catch {
          throw new Error(
            `Bridge could not verify the ${label} file in storage just now. Nothing was published — try Publish again, or re-upload the ${label} in Prepare.`,
          );
        }
        if (referencedArchived) {
          // The title still points at this asset and its object just
          // live-verified; undo the duplicate-cleanup archive so playback
          // and later publishes see a normal active asset.
          await sql`update bridge_assets set
              archived_at = null, archived_by = null, archive_reason = null,
              duplicate_of_asset_id = null, storage_business_state = 'ACTIVE',
              storage_tier = 'STANDARD'
            where id = ${asset.asset_version_id}
              and (not (to_jsonb(bridge_assets) ? 'archived_at')
                or to_jsonb(bridge_assets)->>'archived_at' is not null
                or storage_business_state = 'ABANDONED')`;
        }
      };
      await verifyPublishAsset(masterAsset, "master film", title.master_key);
      await verifyPublishAsset(posterAsset, "poster", title.poster_key);
      // Presentation assets for the Loop catalogue row. Trailer uploads are
      // stored as screener assets, so only a trailer-named, trailer-sized
      // screener (or a real trailer-kind asset) may fill trailer_path; a
      // private buyer screener never does. Hero/backdrop artwork is
      // horizontal only: clean backdrop first, then poster_horizontal /
      // thumbnail (Abijith, 2026-12-20 — horizontal poster in the hero,
      // vertical poster stays on cards). A vertical poster is never
      // stretched into the backdrop slot. Missing presentation assets
      // stay null and never block publish.
      const presentationRows = await sql<{
        asset_version_id: string; kind: string; s3_key: string | null;
        verified_object_key: string | null; byte_size: number | string | null;
        storage_business_state: string; restore_state: string;
        legal_hold: boolean; commercial_hold: boolean;
        archived_at: string | Date | null;
      }>`select id as asset_version_id,kind,s3_key,verified_object_key,byte_size,
          storage_business_state,restore_state,legal_hold,commercial_hold,
          (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
        from bridge_assets
        where title_id=${title.id}
          and kind in ('trailer','screener','backdrop_horizontal','poster_horizontal','thumbnail')
          and (not (to_jsonb(bridge_assets) ? 'archived_at')
            or to_jsonb(bridge_assets)->>'archived_at' is null)
        order by (kind='trailer') desc, created_at desc`;
      const trailerAsset = presentationRows.find(
        (asset) => isPublicTrailerAsset(asset) && isPublishableAsset(asset),
      );
      const backdropAsset =
        presentationRows.find(
          (asset) => asset.kind === "backdrop_horizontal" && isPublishableAsset(asset),
        ) ??
        presentationRows.find(
          (asset) => asset.kind === "poster_horizontal" && isPublishableAsset(asset),
        ) ??
        presentationRows.find(
          (asset) => asset.kind === "thumbnail" && isPublishableAsset(asset),
        );
      const trailerPath = trailerAsset ? assetObjectKey(trailerAsset) : null;
      const backdropPath = backdropAsset ? assetObjectKey(backdropAsset) : null;
      const rentalPriceInr =
        data.accessTier === "TVOD" ? LOOP_TVOD_RENTAL_PRICE_INR : null;
      const existing = await sql<{ id: string }>`select id from loop_titles where bridge_title_id=${title.id} limit 1`;
      const loopTitleId = existing[0]?.id ?? randomUUID();

      await sql`
        insert into loop_titles (
          id, bridge_title_id, slug, title, synopsis, content_type, language, year,
          duration_minutes, poster_path, backdrop_path, trailer_path, playback_path,
          tvod_rental_price, metadata, status, listed,
          published, featured, access_tier, updated_at
        ) values (
          ${loopTitleId}, ${title.id}, ${title.slug}, ${title.name}, ${title.synopsis}, ${loopStageType(title.content_type)},
          ${title.language}, ${title.year}, ${title.runtime_minutes}, ${title.poster_key},
          ${backdropPath}, ${trailerPath}, ${title.master_key}, ${rentalPriceInr},
          ${JSON.stringify({
            source: "crayons-bridge-master-distribution",
            lane: loopStageType(title.content_type),
            rightsGrantId: preflight.rightsGrantId,
            titleLicenseId: activeLicense.id,
            authorizationVersion: 1,
            authorizedBy: actor.userId,
            commercialTerms: preflight.commercialTerms || null,
            exploitation_models: exploitationModels,
            included_with_plan: includedWithPlan,
          })}::jsonb,
          'approved', true, true, false, ${data.accessTier}, now()
        )
        on conflict (bridge_title_id) do update set
          slug=excluded.slug,title=excluded.title,synopsis=excluded.synopsis,
          content_type=excluded.content_type,language=excluded.language,year=excluded.year,
          duration_minutes=excluded.duration_minutes,poster_path=excluded.poster_path,
          backdrop_path=excluded.backdrop_path,trailer_path=excluded.trailer_path,
          playback_path=excluded.playback_path,tvod_rental_price=excluded.tvod_rental_price,
          status='approved',listed=true,published=true,
          access_tier=excluded.access_tier,metadata=excluded.metadata,updated_at=now()
      `;
      await sql`
        insert into bridge_loop_publications (
          id, bridge_title_id, loop_title_id, authorization_status, territories, languages,
          exploitation_models, window_start, window_end, approved_by, approved_at, metadata,
          updated_at, rights_grant_id, title_license_id
        ) values (
          ${randomUUID()}, ${title.id}, ${loopTitleId}, 'authorized', ${data.territories}, ${data.languages},
          ${exploitationModels}, ${data.windowStart}, ${data.windowEnd},
          ${actor.userId}, now(),
          ${JSON.stringify({
            destination: "CRAYONS_LOOP", commercialTerms: preflight.commercialTerms || null,
            included_with_plan: includedWithPlan, exploitation_models: exploitationModels,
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
          ${JSON.stringify([masterAsset!.asset_version_id,posterAsset!.asset_version_id])}::jsonb,
          ${JSON.stringify({titleId:title.id,loopTitleId,slug:title.slug,title:title.name,language:title.language})}::jsonb,
          ${JSON.stringify({accessTier:data.accessTier,exploitationModels,includedWithPlan,commercialTerms:preflight.commercialTerms || null})}::jsonb,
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
        ${`Bridge authorized Crayons Loop. Digital TVOD (₹99 rent), non-exclusive, 80% rights-holder share / 20% Loop commission, worldwide, ${data.languages.join(", ")}; valid ${data.windowStart} to ${data.windowEnd}.`},
        ${`/title/${title.id}?tab=licensing`},'bridge_title',${title.id}
      ) on conflict(event_key) do nothing`;
      await writeAudit({
        actorUserId: actor.userId, action: "distribution.authorize_loop",
        entityType: "bridge_title", entityId: title.id,
        metadata: { destination:"CRAYONS_LOOP",loopTitleId,rightsGrantId:preflight.rightsGrantId,
          titleLicenseId:activeLicense.id,territories:data.territories,languages:data.languages,
          exploitationModels,windowStart:data.windowStart,windowEnd:data.windowEnd },
      },sql);
      return {ok:true,loopTitleId,titleLicenseId:activeLicense.id,destinationPackageId:destinationPackage.id,status:"AUTHORIZED" as const};
    });
  });


/**
 * Removed 2026-12-26 (founder decision): Include in plan no longer exists
 * in Bridge. This server action is kept only so a stale client fails
 * closed with a clear message instead of setting SVOD inclusion. It
 * writes nothing: no grant, publication, Loop title, agreement or
 * entitlement record is created, changed or revoked here.
 */
export const includePublishedTitleInPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    bridgeTitleId: z.string().min(1),
    ownerApprovalConfirmed: z.literal(true),
  }))
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");
    throw new Error(
      "Include in plan is removed. Loop films are TVOD-only: ₹99 rent after the plan/trailer gate. A subscription alone does not unlock the full film.",
    );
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
        exploitationModels: loopExploitationModels(publication.exploitation_models).length
          ? loopExploitationModels(publication.exploitation_models)
          : ["TVOD"],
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
        exploitationModels: ["TVOD"],
        includedWithPlan: false,
        tvodRentalPriceInr: LOOP_TVOD_RENTAL_PRICE_INR,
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

// ---------------------------------------------------------------------------
// Cinema owner publish-to-Loop handling.
// Owners (independent_creator / studio) never hold "loop.publish": they see a
// readiness checklist for their own film and may *request* publication.
// Requests are recorded in bridge_audit_logs (no schema change) and surface in
// Super Admin, where only a loop.publish holder can approve by publishing
// through authorizeLoopPublication above, or reject with a reason. No rights,
// QC or legal gate is bypassed anywhere in this flow.
// ---------------------------------------------------------------------------

async function requireOwnTitle(sql: Sql, actor: { userId: string; accountType: string; internalRole: string | null; organizationId?: string | null; emailVerified?: boolean }, titleId: string) {
  const founderDualCapability =
    actor.internalRole === "super_admin" && actor.accountType === "independent_creator";
  if ((actor.internalRole && !founderDualCapability) || !["studio", "independent_creator"].includes(actor.accountType))
    throw new Error("Forbidden");
  const [title] = await sql<{ id: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null; name: string; slug: string; status: string }>`
    select id, owner_user_id, owner_account_type, owner_organization_id, name, slug, status from bridge_titles where id = ${titleId} limit 1`;
  // Same studio-organisation rule as canReadTitle: studio-owned titles are
  // readable by verified members of that studio, not only the exact profile.
  const orgMember = title ? sharesStudioOrganization(actor as never, {
    ownerUserId: title.owner_user_id,
    ownerAccountType: title.owner_account_type as never,
    ownerOrganizationId: title.owner_organization_id,
  }) : false;
  if (!title || (title.owner_user_id !== actor.userId && !orgMember)) throw new Error("Not found");
  return title;
}

export const getOwnLoopPublishReadiness = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const title = await requireOwnTitle(sql, actor, data.titleId);
    const [row] = await sql<{
      master_key: string | null; poster_key: string | null; synopsis: string;
      language: string; runtime_minutes: number | null;
      license_status: string | null; valid_grant: boolean; qc_approved: boolean;
      legal_approved: boolean; ott_preparation_status: string | null;
      packaging_status: string | null; curation_status: string | null;
      delivery_status: string | null; published: boolean | null;
      request_action: string | null; request_at: string | Date | null;
      request_metadata: string | null;
    }>`
      select b.master_key, b.poster_key, b.synopsis, b.language, b.runtime_minutes,
        (select l.status from bridge_title_licenses l
          where l.title_id = b.id and l.owner_user_id = b.owner_user_id
          order by l.created_at desc limit 1) as license_status,
        exists(select 1 from bridge_rights_grants g
          where g.title_id = b.id and g.status = 'VALID'
            and g.territories @> '["WORLDWIDE"]'::jsonb
            and (b.language is null or g.languages @> jsonb_build_array(b.language))
            and g.window_start <= now() and g.window_end > now()) as valid_grant,
        exists(select 1 from bridge_qc_cases q
          where q.title_id = b.id and q.status = 'PASSED'
            and q.reviewer_findings->0->>'masterKey' = b.master_key
            and q.reviewer_findings->0->>'posterKey' = b.poster_key) as qc_approved,
        exists(select 1 from bridge_legal_cases lc
          join bridge_rights_grants rg on rg.id::text = lc.evidence->0->>'grantId'
          where lc.title_id = b.id and lc.status = 'APPROVED'
            and rg.title_id = b.id and rg.status = 'VALID'
            and rg.territories @> '["WORLDWIDE"]'::jsonb
            and rg.languages @> jsonb_build_array(b.language)
            and rg.window_start <= now() and rg.window_end > now()) as legal_approved,
        g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status,
        l.published,
        req.action as request_action, req.created_at as request_at, req.metadata as request_metadata
      from bridge_titles b
      left join bridge_title_gate_certifications g on g.title_id = b.id
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      left join lateral (
        select a.action, a.created_at, a.metadata from bridge_audit_logs a
        where a.entity_type = 'bridge_title' and a.entity_id = b.id
          and a.action in ('loop.publish_requested', 'loop.publish_request_rejected', 'distribution.authorize_loop')
        order by a.created_at desc limit 1
      ) req on true
      where b.id = ${data.titleId} limit 1`;
    const checklist = buildPublishChecklist({
      hasMaster: Boolean(row?.master_key),
      hasPoster: Boolean(row?.poster_key),
      metadataComplete: Boolean(row?.synopsis && row?.language && row?.runtime_minutes),
      licenseStatus: row?.license_status ?? null,
      validGrant: Boolean(row?.valid_grant),
      legalApproved: Boolean(row?.legal_approved),
      qcApproved: Boolean(row?.qc_approved),
      ottStatus: row?.ott_preparation_status ?? null,
      packagingStatus: row?.packaging_status ?? null,
      curationStatus: row?.curation_status ?? null,
      deliveryStatus: row?.delivery_status ?? null,
    }, actor.internalRole ? "internal" : "owner");
    let requestStatus: "NONE" | "PENDING" | "REJECTED" | "APPROVED" = "NONE";
    let rejectionReason: string | null = null;
    if (row?.request_action === "loop.publish_requested") requestStatus = "PENDING";
    if (row?.request_action === "loop.publish_request_rejected") {
      requestStatus = "REJECTED";
      try { rejectionReason = (JSON.parse(row.request_metadata || "{}") as { reason?: string }).reason ?? null; } catch { rejectionReason = null; }
    }
    if (row?.request_action === "distribution.authorize_loop" || row?.published) requestStatus = "APPROVED";
    return {
      titleId: title.id,
      titleName: title.name,
      slug: title.slug,
      status: title.status,
      licenseStatus: row?.license_status ?? null,
      published: Boolean(row?.published),
      checklist,
      ownerReady: checklist.filter((item) => item.actor === "owner").every((item) => item.done),
      allReady: checklist.every((item) => item.done),
      requestStatus,
      rejectionReason,
      requestedAt: iso(row?.request_at ?? null),
    };
  });

/**
 * Owner-safe gate booleans for status chips, from the same predicates as
 * the Publish to Loop checklist. Separate from getTitleWorkflow so that
 * endpoint never queries restricted legal/QC data for ordinary readers;
 * this returns booleans only, to the title owner or internal staff.
 */
export const getTitleGateSummary = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const [title] = await sql<{ owner_user_id: string }>`
      select owner_user_id from bridge_titles where id = ${data.titleId} limit 1`;
    const isOwner =
      !actor.internalRole &&
      ["studio", "independent_creator"].includes(actor.accountType) &&
      title?.owner_user_id === actor.userId;
    if (!title || (!actor.internalRole && !isOwner)) throw new Error("Not found");
    const [row] = await sql<{
      qc_current: boolean; legal_approved: boolean; valid_grant: boolean;
      licence_accepted: boolean; licence_proposed: boolean; published: boolean | null;
      ott_preparation_status: string | null; packaging_status: string | null;
      curation_status: string | null; delivery_status: string | null;
    }>`select
        exists(select 1 from bridge_qc_cases q
          where q.title_id = b.id and q.status = 'PASSED'
            and q.reviewer_findings->0->>'masterKey' = b.master_key
            and q.reviewer_findings->0->>'posterKey' = b.poster_key) as qc_current,
        exists(select 1 from bridge_legal_cases lc
          join bridge_rights_grants rg on rg.id::text = lc.evidence->0->>'grantId'
          where lc.title_id = b.id and lc.status = 'APPROVED'
            and rg.title_id = b.id and rg.status = 'VALID'
            and rg.territories @> '["WORLDWIDE"]'::jsonb
            and rg.languages @> jsonb_build_array(b.language)
            and rg.window_start <= now() and rg.window_end > now()) as legal_approved,
        exists(select 1 from bridge_rights_grants g
          where g.title_id = b.id and g.status = 'VALID'
            and g.territories @> '["WORLDWIDE"]'::jsonb
            and (b.language is null or g.languages @> jsonb_build_array(b.language))
            and g.window_start <= now() and g.window_end > now()) as valid_grant,
        exists(select 1 from bridge_title_licenses l
          where l.title_id = b.id and l.owner_user_id = b.owner_user_id
            and l.status in ('OWNER_ACCEPTED','APPROVED','AUTHORIZED')) as licence_accepted,
        exists(select 1 from bridge_title_licenses l
          where l.title_id = b.id and l.owner_user_id = b.owner_user_id
            and l.status = 'PENDING_OWNER_ACCEPTANCE') as licence_proposed,
        g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status,
        (lt.published and p.window_start <= now() and p.window_end > now()) as published
      from bridge_titles b
      left join bridge_title_gate_certifications g on g.title_id = b.id
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles lt on lt.id = p.loop_title_id
      where b.id = ${data.titleId} limit 1`;
    return {
      qcCurrent: Boolean(row?.qc_current),
      legalApproved: Boolean(row?.legal_approved),
      validGrant: Boolean(row?.valid_grant),
      licenceAccepted: Boolean(row?.licence_accepted),
      licenceProposed: Boolean(row?.licence_proposed),
      published: Boolean(row?.published),
      ottReady: row?.ott_preparation_status === "READY",
      packagingComplete: row?.packaging_status === "COMPLETE",
      curationApproved: row?.curation_status === "APPROVED",
      deliveryReady: row?.delivery_status === "READY",
    };
  });

/**
 * Internal (Super Admin / staff) view of the same publish gates the owner
 * sees, built from the identical predicates via buildPublishChecklist so
 * both views always agree. Read-only; certification actions live in
 * setBuyerPublicationGate (admin-workstations) and the Business desk.
 */
export const getTitlePublishGates = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.internalRole) throw new Error("Not found");
    const sql = await getSql();
    const [row] = await sql<{
      name: string; slug: string; status: string;
      master_key: string | null; poster_key: string | null; synopsis: string;
      language: string; runtime_minutes: number | null;
      license_status: string | null; valid_grant: boolean; qc_approved: boolean;
      legal_approved: boolean; ott_preparation_status: string | null;
      packaging_status: string | null; curation_status: string | null;
      delivery_status: string | null; published: boolean | null;
    }>`
      select b.name, b.slug, b.status, b.master_key, b.poster_key, b.synopsis,
        b.language, b.runtime_minutes,
        (select l.status from bridge_title_licenses l
          where l.title_id = b.id and l.owner_user_id = b.owner_user_id
          order by l.created_at desc limit 1) as license_status,
        exists(select 1 from bridge_rights_grants g
          where g.title_id = b.id and g.status = 'VALID'
            and g.territories @> '["WORLDWIDE"]'::jsonb
            and (b.language is null or g.languages @> jsonb_build_array(b.language))
            and g.window_start <= now() and g.window_end > now()) as valid_grant,
        exists(select 1 from bridge_qc_cases q
          where q.title_id = b.id and q.status = 'PASSED'
            and q.reviewer_findings->0->>'masterKey' = b.master_key
            and q.reviewer_findings->0->>'posterKey' = b.poster_key) as qc_approved,
        exists(select 1 from bridge_legal_cases lc
          join bridge_rights_grants rg on rg.id::text = lc.evidence->0->>'grantId'
          where lc.title_id = b.id and lc.status = 'APPROVED'
            and rg.title_id = b.id and rg.status = 'VALID'
            and rg.territories @> '["WORLDWIDE"]'::jsonb
            and rg.languages @> jsonb_build_array(b.language)
            and rg.window_start <= now() and rg.window_end > now()) as legal_approved,
        g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status,
        (l.published and p.window_start <= now() and p.window_end > now()) as published
      from bridge_titles b
      left join bridge_title_gate_certifications g on g.title_id = b.id
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      where b.id = ${data.titleId} limit 1`;
    if (!row) throw new Error("Title not found");
    const checklist = buildPublishChecklist({
      hasMaster: Boolean(row.master_key),
      hasPoster: Boolean(row.poster_key),
      metadataComplete: Boolean(row.synopsis && row.language && row.runtime_minutes),
      licenseStatus: row.license_status,
      validGrant: Boolean(row.valid_grant),
      legalApproved: Boolean(row.legal_approved),
      qcApproved: Boolean(row.qc_approved),
      ottStatus: row.ott_preparation_status,
      packagingStatus: row.packaging_status,
      curationStatus: row.curation_status,
      deliveryStatus: row.delivery_status,
    });
    return {
      titleId: data.titleId,
      titleName: row.name,
      slug: row.slug,
      status: row.status,
      licenseStatus: row.license_status,
      published: Boolean(row.published),
      checklist,
      allReady: checklist.every((item) => item.done),
      certifications: {
        ott: row.ott_preparation_status,
        packaging: row.packaging_status,
        curation: row.curation_status,
        delivery: row.delivery_status,
      },
    };
  });

export const requestLoopPublication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), note: z.string().trim().max(1000).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const title = await requireOwnTitle(sql, actor, data.titleId);
    const [latest] = await sql<{ action: string }>`
      select action from bridge_audit_logs
      where entity_type = 'bridge_title' and entity_id = ${data.titleId}
        and action in ('loop.publish_requested', 'loop.publish_request_rejected', 'distribution.authorize_loop')
      order by created_at desc limit 1`;
    if (latest?.action === "loop.publish_requested")
      return { ok: true, status: "PENDING" as const, alreadyRequested: true };
    await writeAudit({
      actorUserId: actor.userId,
      action: "loop.publish_requested",
      entityType: "bridge_title",
      entityId: title.id,
      metadata: { note: data.note ?? null, titleName: title.name },
    });
    return { ok: true, status: "PENDING" as const, alreadyRequested: false };
  });

export const listLoopPublishRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");
    const sql = await getSql();
    const rows = await sql<{
      title_id: string; title_name: string; slug: string; status: string;
      requested_by: string; requested_at: string | Date; metadata: string | null;
    }>`
      select distinct on (a.entity_id)
        a.entity_id as title_id, b.name as title_name, b.slug, b.status,
        a.actor_user_id as requested_by, a.created_at as requested_at, a.metadata
      from bridge_audit_logs a
      join bridge_titles b on b.id = a.entity_id
      where a.entity_type = 'bridge_title' and a.action = 'loop.publish_requested'
        and not exists (
          select 1 from bridge_audit_logs later
          where later.entity_type = 'bridge_title' and later.entity_id = a.entity_id
            and later.action in ('loop.publish_request_rejected', 'distribution.authorize_loop')
            and later.created_at > a.created_at
        )
      order by a.entity_id, a.created_at desc
      limit 100`;
    return {
      requests: rows.map((row) => {
        let note: string | null = null;
        try { note = (JSON.parse(row.metadata || "{}") as { note?: string }).note ?? null; } catch { note = null; }
        return {
          titleId: row.title_id,
          titleName: row.title_name,
          slug: row.slug,
          status: row.status,
          requestedBy: row.requested_by,
          requestedAt: iso(row.requested_at),
          note,
        };
      }),
    };
  });

export const rejectLoopPublishRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), reason: z.string().trim().min(4).max(1000) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");
    const sql = await getSql();
    const [title] = await sql<{ id: string; owner_user_id: string; name: string }>`
      select id, owner_user_id, name from bridge_titles where id = ${data.titleId} limit 1`;
    if (!title) throw new Error("Title not found");
    await writeAudit({
      actorUserId: actor.userId,
      action: "loop.publish_request_rejected",
      entityType: "bridge_title",
      entityId: title.id,
      metadata: { reason: data.reason },
    });
    await sql`insert into bridge_notifications(
        event_key, recipient_user_id, category, title, message, target_path, source_type, source_id
      ) values (
        ${"loop-publish-rejected:" + title.id + ":" + Date.now()}, ${title.owner_user_id}, 'PUBLISHING',
        'Loop publish request needs changes', ${data.reason},
        ${"/title/" + title.id}, 'bridge_title', ${title.id}
      ) on conflict (event_key) do nothing`;
    return { ok: true, status: "REJECTED" as const };
  });

                   )
                   or (
                     a.id is not null
                     and a.s3_key like ('%.verified/' || a.id::text)
                   )
                 )
             ) as artwork_verified,
             coalesce((
               select jsonb_agg(lc.evidence->0->>'grantId')
               from bridge_legal_cases lc
               where lc.title_id=b.id and lc.status='APPROVED'
             ), '[]'::jsonb) as legal_grant_ids,
             g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status
      from bridge_titles b
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      left join bridge_title_gate_certifications g on g.title_id = b.id
      order by b.updated_at desc
      limit 200
    `;

    const grants = await sql<BridgeRightsGrant & { title_id: string; evidence: Array<{ commercialTerms?: CommercialTermsSummary }> | null }>`
      select id, title_id, status, territories, languages, media, window_start, window_end, exclusivity, evidence
      from bridge_rights_grants where status = 'VALID'
    `;

    // authorizeLoopPublication also requires an approved, owner-accepted,
    // currently active title licence matching the grant. Readiness must
    // include it, or a VALID grant without a licence would look ready
    // and then fail authorization.
    const activeLicences = await sql<{ title_id: string; rights_grant_id: string }>`
      select title_id, rights_grant_id from bridge_title_licenses
      where status in ('APPROVED','AUTHORIZED')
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
    `;

    // Read-only owner-acceptance signal for the separate release-gate
    // display. Matches the licence_accepted predicate used below
    // (status OWNER_ACCEPTED/APPROVED/AUTHORIZED), plus a recorded
    // owner_accepted_at. Owner acceptance is NOT legal approval and
    // does not affect readiness, blockers or authorization.
    const ownerAcceptedLicences = await sql<{ title_id: string }>`
      select distinct title_id from bridge_title_licenses
      where owner_accepted_at is not null
         or status in ('OWNER_ACCEPTED','APPROVED','AUTHORIZED')
    `;

    return {
      titles: rows.map((r) => {
        const titleGrants = grants.filter((grant) => grant.title_id === r.id);
        // Pre-publication there is no publication row yet, so derive the
        // candidate exactly as runLoopPublicationPreflight does: a VALID
        // grant covering WORLDWIDE TVOD in the title's original language
        // over its own explicit window. Without this, readiness always
        // reported false rights/legal/window blockers for unpublished
        // films, even with a VALID grant + legal approval on file.
        const candidateGrant = r.loop_title_id
          ? null
          : titleGrants.find((grant) =>
              grant.window_start && grant.window_end &&
              findCoveringRightsGrant([grant], {
                destination: "CRAYONS_LOOP",
                territories: ["WORLDWIDE"],
                languages: [r.language],
                exploitationModels: ["TVOD"],
                windowStart: iso(grant.window_start),
                windowEnd: iso(grant.window_end),
              }),
            ) ?? null;
        const coveringGrant = r.loop_title_id
          ? findCoveringRightsGrant(titleGrants, {
              destination: "CRAYONS_LOOP",
              territories: r.territories || [],
              languages: r.languages || [],
              exploitationModels: loopExploitationModels(r.exploitation_models).length
                ? loopExploitationModels(r.exploitation_models)
                : ["TVOD"],
              windowStart: iso(r.window_start),
              windowEnd: iso(r.window_end),
            })
          : candidateGrant;
        const legalGrantIds = Array.isArray(r.legal_grant_ids) ? r.legal_grant_ids : [];
        const legalApproved = Boolean(coveringGrant && legalGrantIds.includes(coveringGrant.id));
        const commercialTerms = grants.find((grant) => grant.id === coveringGrant?.id)?.evidence?.[0]?.commercialTerms;
        const commercialTermsValid = commercialTermsCoverLoop(
          commercialTerms,
          loopExploitationModels(r.exploitation_models).length ? loopExploitationModels(r.exploitation_models) : ["TVOD"],
        );
        const gatesReady =
          r.ott_preparation_status === "READY" &&
          r.packaging_status === "COMPLETE" &&
          r.curation_status === "APPROVED" &&
          r.delivery_status === "READY";
        const publicationWindowEnded = Boolean(
          r.window_end && new Date(r.window_end).getTime() <= Date.now(),
        );
        const windowStart = r.loop_title_id ? r.window_start : candidateGrant?.window_start;
        const windowEnd = r.loop_title_id ? r.window_end : candidateGrant?.window_end;
        const publicationWindowOpen = Boolean(
          windowStart && windowEnd &&
          new Date(windowStart).getTime() <= Date.now() &&
          new Date(windowEnd).getTime() > Date.now(),
        );
        const effectiveAuthorizationStatus =
          publicationWindowEnded && ["AUTHORIZED", "LIVE"].includes((r.authorization_status || "").toUpperCase())
            ? "EXPIRED"
            : (r.authorization_status?.toUpperCase() || "PENDING");
        const testTitle = isObviousTestTitle(r.name);
        const licenceActive = Boolean(
          coveringGrant &&
          activeLicences.some((licence) => licence.title_id === r.id && licence.rights_grant_id === coveringGrant.id),
        );
        const isReady =
          !testTitle &&
          Boolean(coveringGrant) &&
          licenceActive &&
          publicationWindowOpen &&
          legalApproved &&
          commercialTermsValid &&
          Boolean(r.qc_approved) &&
          gatesReady &&
          [
            "LICENSING_READY",
            "LIVE_FOR_BUYERS",
            "IN_NEGOTIATION",
            "LICENSED",
            "DELIVERED",
          ].includes(r.status) &&
          Boolean(r.master_key) &&
          Boolean(r.poster_key);

        const blockers: string[] = [];
        if (testTitle) blockers.push("Test/internal title — excluded from Loop, Buyers and Investors routing");
        if (!coveringGrant)
          blockers.push("A matching rights grant and explicit publication dimensions are required");
        if (!licenceActive)
          blockers.push("No Bridge-approved owner-consented title licence is active for this grant");
        if (!publicationWindowOpen)
          blockers.push(publicationWindowEnded ? "The Loop publication window has expired" : "An active Loop publication window is required");
        if (!r.qc_approved) blockers.push("QC approval for the current master and artwork is required");
        if (!legalApproved) blockers.push("Legal approval must reference the active rights grant");
        if (!commercialTermsValid) blockers.push("Loop requires 80% rights holder / 20% Loop and recorded TVOD");
        if (r.ott_preparation_status !== "READY") blockers.push("OTT preparation is not certified READY");
        if (r.packaging_status !== "COMPLETE") blockers.push("Consumer packaging is not certified COMPLETE");
        if (r.curation_status !== "APPROVED") blockers.push("Editorial curation is not APPROVED");
        if (r.delivery_status !== "READY") blockers.push("Final delivery is not certified READY");
        if (
          ![
            "LICENSING_READY",
            "LIVE_FOR_BUYERS",
            "IN_NEGOTIATION",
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
          // Read-only Publishing metadata preview signals. No object
          // key, bucket or checksum is exposed to the client.
          metadataVerified: Boolean(r.qc_approved && r.legal_approved),
          artworkVerified: Boolean(r.artwork_verified),
          // Separate release gates, derived only from values already
          // computed above. Display-only: isReady/blockers and backend
          // publication authorization are unchanged.
          gates: deriveReleaseGates({
            ownerAccepted: ownerAcceptedLicences.some((licence) => licence.title_id === r.id),
            legalApproved,
            rightsGrantValid: Boolean(coveringGrant),
            artworkProvenanceVerified: Boolean(r.artwork_verified),
            qcApproved: Boolean(r.qc_approved),
            published: Boolean(r.published) && !publicationWindowEnded,
            playbackPath: r.playback_path,
          }),
          ready: isReady,
          testTitle,
          blockers,
          publication: r.loop_title_id
            ? {
                destination: "CRAYONS_LOOP" as const,
                loopTitleId: r.loop_title_id,
                authorizationStatus: effectiveAuthorizationStatus as DistributionAuthorizationStatus,
                territories: r.territories || ["IN"],
                languages: r.languages || [r.language],
                exploitationModels: ["TVOD"],
                includedWithPlan: false,
                tvodRentalPriceInr: LOOP_TVOD_RENTAL_PRICE_INR,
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
    const exploitationModels = loopExploitationModels(data.exploitationModels);
    if (data.accessTier !== "TVOD" || !exploitationModels.includes("TVOD") ||
        exploitationModels.length !== data.exploitationModels.length) {
      throw new Error("Consumer access must be TVOD only (₹99 rent). Include in plan / SVOD plan inclusion is removed.");
    }
    const includedWithPlan = false;
    return (await getSql()).transaction(async (sql) => {
      const [lockedTitle] = await sql<{ name: string }>`select name from bridge_titles where id=${data.bridgeTitleId} for update`;
      if (!lockedTitle) throw new Error("Title not found");
      if (isObviousTestTitle(lockedTitle.name)) throw new Error("Test/internal titles cannot be routed to Loop, Buyers or Investors");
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
        exploitationModels,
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
        asset_version_id: string; kind: string; s3_key: string | null; verified_object_key: string | null;
        storage_provider: string | null; storage_bucket: string | null;
        storage_verified_at: string | Date | null; checksum_sha256: string | null;
        byte_size: number | string | null; storage_business_state: string;
        restore_state: string; legal_hold: boolean; commercial_hold: boolean;
        archived_at: string | Date | null;
      }>`select id as asset_version_id,kind,s3_key,verified_object_key,storage_provider,storage_bucket,
          storage_verified_at,checksum_sha256,byte_size,storage_business_state,restore_state,
          legal_hold,commercial_hold,
          (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
        from bridge_assets
        where title_id=${title.id}
          and (
            (kind='master' and (s3_key=${title.master_key} or verified_object_key=${title.master_key}
              or s3_key || '.verified/' || id::text = ${title.master_key}))
            or
            (kind in ('poster','poster_vertical') and (s3_key=${title.poster_key} or verified_object_key=${title.poster_key}
              or s3_key || '.verified/' || id::text = ${title.poster_key}))
          )
        order by (to_jsonb(bridge_assets)->>'archived_at') is not null, created_at desc`;
      // First publishable row backing each title pointer (exact, DIT, or
      // sealed-pointer-over-source-key). Duplicate rows must not shadow the
      // usable one; a referenced row duplicate cleanup archived is the
      // fallback and is restored below after live OCI verification.
      const pickAsset = (kinds: string[], pointer: string | null) => {
        const rows = assetRows.filter(
          (asset) => kinds.includes(asset.kind) && assetMatchesTitlePointer(asset, pointer),
        );
        return (
          rows.find((asset) => !asset.archived_at && isPublishableAsset(asset)) ??
          rows.find((asset) => isReferencedArchivedAsset(asset, pointer)) ??
          rows[0]
        );
      };
      const masterAsset = pickAsset(["master"], title.master_key);
      const posterAsset = pickAsset(["poster", "poster_vertical"], title.poster_key);
      // DIT-mirrored provenance is already OCI-verified. Sealed uploads and
      // legacy catalogue assets have no DIT columns, so verify the exact
      // pointer object live in OCI (HeadObject, exact byte size, ETag)
      // before authorising instead of blocking publish on missing columns.
      const verifyPublishAsset = async (
        asset: typeof assetRows[number] | undefined,
        label: string,
        pointer: string | null,
      ) => {
        const referencedArchived = isReferencedArchivedAsset(asset, pointer);
        if (!asset?.asset_version_id || (!isPublishableAsset(asset) && !referencedArchived)) {
          throw new Error(
            `Loop package requires a verified ${label} asset. Re-upload the ${label} in Prepare so Bridge can verify it in storage.`,
          );
        }
        if (!referencedArchived && !needsLiveOciVerification(asset)) return;
        const objectKey = publishObjectKey(asset, pointer);
        try {
          const { verifyObject } = await import("./oci-object-storage.server");
          const head = await verifyObject(objectKey!, null, asset.storage_bucket || undefined);
          if (!head.etag || head.byteSize !== Number(asset.byte_size)) {
            throw new Error("size or ETag mismatch");
          }
        } catch {
          throw new Error(
            `Bridge could not verify the ${label} file in storage just now. Nothing was published — try Publish again, or re-upload the ${label} in Prepare.`,
          );
        }
        if (referencedArchived) {
          // The title still points at this asset and its object just
          // live-verified; undo the duplicate-cleanup archive so playback
          // and later publishes see a normal active asset.
          await sql`update bridge_assets set
              archived_at = null, archived_by = null, archive_reason = null,
              duplicate_of_asset_id = null, storage_business_state = 'ACTIVE',
              storage_tier = 'STANDARD'
            where id = ${asset.asset_version_id}
              and (not (to_jsonb(bridge_assets) ? 'archived_at')
                or to_jsonb(bridge_assets)->>'archived_at' is not null
                or storage_business_state = 'ABANDONED')`;
        }
      };
      await verifyPublishAsset(masterAsset, "master film", title.master_key);
      await verifyPublishAsset(posterAsset, "poster", title.poster_key);
      // Presentation assets for the Loop catalogue row. Trailer uploads are
      // stored as screener assets, so only a trailer-named, trailer-sized
      // screener (or a real trailer-kind asset) may fill trailer_path; a
      // private buyer screener never does. Hero/backdrop artwork is
      // horizontal only: clean backdrop first, then poster_horizontal /
      // thumbnail (Abijith, 2026-12-20 — horizontal poster in the hero,
      // vertical poster stays on cards). A vertical poster is never
      // stretched into the backdrop slot. Missing presentation assets
      // stay null and never block publish.
      const presentationRows = await sql<{
        asset_version_id: string; kind: string; s3_key: string | null;
        verified_object_key: string | null; byte_size: number | string | null;
        storage_business_state: string; restore_state: string;
        legal_hold: boolean; commercial_hold: boolean;
        archived_at: string | Date | null;
      }>`select id as asset_version_id,kind,s3_key,verified_object_key,byte_size,
          storage_business_state,restore_state,legal_hold,commercial_hold,
          (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
        from bridge_assets
        where title_id=${title.id}
          and kind in ('trailer','screener','backdrop_horizontal','poster_horizontal','thumbnail')
          and (not (to_jsonb(bridge_assets) ? 'archived_at')
            or to_jsonb(bridge_assets)->>'archived_at' is null)
        order by (kind='trailer') desc, created_at desc`;
      const trailerAsset = presentationRows.find(
        (asset) => isPublicTrailerAsset(asset) && isPublishableAsset(asset),
      );
      const backdropAsset =
        presentationRows.find(
          (asset) => asset.kind === "backdrop_horizontal" && isPublishableAsset(asset),
        ) ??
        presentationRows.find(
          (asset) => asset.kind === "poster_horizontal" && isPublishableAsset(asset),
        ) ??
        presentationRows.find(
          (asset) => asset.kind === "thumbnail" && isPublishableAsset(asset),
        );
      const trailerPath = trailerAsset ? assetObjectKey(trailerAsset) : null;
      const backdropPath = backdropAsset ? assetObjectKey(backdropAsset) : null;
      const rentalPriceInr =
        data.accessTier === "TVOD" ? LOOP_TVOD_RENTAL_PRICE_INR : null;
      const existing = await sql<{ id: string }>`select id from loop_titles where bridge_title_id=${title.id} limit 1`;
      const loopTitleId = existing[0]?.id ?? randomUUID();

      await sql`
        insert into loop_titles (
          id, bridge_title_id, slug, title, synopsis, content_type, language, year,
          duration_minutes, poster_path, backdrop_path, trailer_path, playback_path,
          tvod_rental_price, metadata, status, listed,
          published, featured, access_tier, updated_at
        ) values (
          ${loopTitleId}, ${title.id}, ${title.slug}, ${title.name}, ${title.synopsis}, ${loopStageType(title.content_type)},
          ${title.language}, ${title.year}, ${title.runtime_minutes}, ${title.poster_key},
          ${backdropPath}, ${trailerPath}, ${title.master_key}, ${rentalPriceInr},
          ${JSON.stringify({
            source: "crayons-bridge-master-distribution",
            lane: loopStageType(title.content_type),
            rightsGrantId: preflight.rightsGrantId,
            titleLicenseId: activeLicense.id,
            authorizationVersion: 1,
            authorizedBy: actor.userId,
            commercialTerms: preflight.commercialTerms || null,
            exploitation_models: exploitationModels,
            included_with_plan: includedWithPlan,
          })}::jsonb,
          'approved', true, true, false, ${data.accessTier}, now()
        )
        on conflict (bridge_title_id) do update set
          slug=excluded.slug,title=excluded.title,synopsis=excluded.synopsis,
          content_type=excluded.content_type,language=excluded.language,year=excluded.year,
          duration_minutes=excluded.duration_minutes,poster_path=excluded.poster_path,
          backdrop_path=excluded.backdrop_path,trailer_path=excluded.trailer_path,
          playback_path=excluded.playback_path,tvod_rental_price=excluded.tvod_rental_price,
          status='approved',listed=true,published=true,
          access_tier=excluded.access_tier,metadata=excluded.metadata,updated_at=now()
      `;
      await sql`
        insert into bridge_loop_publications (
          id, bridge_title_id, loop_title_id, authorization_status, territories, languages,
          exploitation_models, window_start, window_end, approved_by, approved_at, metadata,
          updated_at, rights_grant_id, title_license_id
        ) values (
          ${randomUUID()}, ${title.id}, ${loopTitleId}, 'authorized', ${data.territories}, ${data.languages},
          ${exploitationModels}, ${data.windowStart}, ${data.windowEnd},
          ${actor.userId}, now(),
          ${JSON.stringify({
            destination: "CRAYONS_LOOP", commercialTerms: preflight.commercialTerms || null,
            included_with_plan: includedWithPlan, exploitation_models: exploitationModels,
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
          ${JSON.stringify([masterAsset!.asset_version_id,posterAsset!.asset_version_id])}::jsonb,
          ${JSON.stringify({titleId:title.id,loopTitleId,slug:title.slug,title:title.name,language:title.language})}::jsonb,
          ${JSON.stringify({accessTier:data.accessTier,exploitationModels,includedWithPlan,commercialTerms:preflight.commercialTerms || null})}::jsonb,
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
        ${`Bridge authorized Crayons Loop. Digital TVOD (₹99 rent), non-exclusive, 80% rights-holder share / 20% Loop commission, worldwide, ${data.languages.join(", ")}; valid ${data.windowStart} to ${data.windowEnd}.`},
        ${`/title/${title.id}?tab=licensing`},'bridge_title',${title.id}
      ) on conflict(event_key) do nothing`;
      await writeAudit({
        actorUserId: actor.userId, action: "distribution.authorize_loop",
        entityType: "bridge_title", entityId: title.id,
        metadata: { destination:"CRAYONS_LOOP",loopTitleId,rightsGrantId:preflight.rightsGrantId,
          titleLicenseId:activeLicense.id,territories:data.territories,languages:data.languages,
          exploitationModels,windowStart:data.windowStart,windowEnd:data.windowEnd },
      },sql);
      return {ok:true,loopTitleId,titleLicenseId:activeLicense.id,destinationPackageId:destinationPackage.id,status:"AUTHORIZED" as const};
    });
  });


/**
 * Removed 2026-12-26 (founder decision): Include in plan no longer exists
 * in Bridge. This server action is kept only so a stale client fails
 * closed with a clear message instead of setting SVOD inclusion. It
 * writes nothing: no grant, publication, Loop title, agreement or
 * entitlement record is created, changed or revoked here.
 */
export const includePublishedTitleInPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    bridgeTitleId: z.string().min(1),
    ownerApprovalConfirmed: z.literal(true),
  }))
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");
    throw new Error(
      "Include in plan is removed. Loop films are TVOD-only: ₹99 rent after the plan/trailer gate. A subscription alone does not unlock the full film.",
    );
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
        exploitationModels: loopExploitationModels(publication.exploitation_models).length
          ? loopExploitationModels(publication.exploitation_models)
          : ["TVOD"],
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
        exploitationModels: ["TVOD"],
        includedWithPlan: false,
        tvodRentalPriceInr: LOOP_TVOD_RENTAL_PRICE_INR,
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

// ---------------------------------------------------------------------------
// Cinema owner publish-to-Loop handling.
// Owners (independent_creator / studio) never hold "loop.publish": they see a
// readiness checklist for their own film and may *request* publication.
// Requests are recorded in bridge_audit_logs (no schema change) and surface in
// Super Admin, where only a loop.publish holder can approve by publishing
// through authorizeLoopPublication above, or reject with a reason. No rights,
// QC or legal gate is bypassed anywhere in this flow.
// ---------------------------------------------------------------------------

async function requireOwnTitle(sql: Sql, actor: { userId: string; accountType: string; internalRole: string | null; organizationId?: string | null; emailVerified?: boolean }, titleId: string) {
  const founderDualCapability =
    actor.internalRole === "super_admin" && actor.accountType === "independent_creator";
  if ((actor.internalRole && !founderDualCapability) || !["studio", "independent_creator"].includes(actor.accountType))
    throw new Error("Forbidden");
  const [title] = await sql<{ id: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null; name: string; slug: string; status: string }>`
    select id, owner_user_id, owner_account_type, owner_organization_id, name, slug, status from bridge_titles where id = ${titleId} limit 1`;
  // Same studio-organisation rule as canReadTitle: studio-owned titles are
  // readable by verified members of that studio, not only the exact profile.
  const orgMember = title ? sharesStudioOrganization(actor as never, {
    ownerUserId: title.owner_user_id,
    ownerAccountType: title.owner_account_type as never,
    ownerOrganizationId: title.owner_organization_id,
  }) : false;
  if (!title || (title.owner_user_id !== actor.userId && !orgMember)) throw new Error("Not found");
  return title;
}

export const getOwnLoopPublishReadiness = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const title = await requireOwnTitle(sql, actor, data.titleId);
    const [row] = await sql<{
      master_key: string | null; poster_key: string | null; synopsis: string;
      language: string; runtime_minutes: number | null;
      license_status: string | null; valid_grant: boolean; qc_approved: boolean;
      legal_approved: boolean; ott_preparation_status: string | null;
      packaging_status: string | null; curation_status: string | null;
      delivery_status: string | null; published: boolean | null;
      request_action: string | null; request_at: string | Date | null;
      request_metadata: string | null;
    }>`
      select b.master_key, b.poster_key, b.synopsis, b.language, b.runtime_minutes,
        (select l.status from bridge_title_licenses l
          where l.title_id = b.id and l.owner_user_id = b.owner_user_id
          order by l.created_at desc limit 1) as license_status,
        exists(select 1 from bridge_rights_grants g
          where g.title_id = b.id and g.status = 'VALID'
            and g.territories @> '["WORLDWIDE"]'::jsonb
            and (b.language is null or g.languages @> jsonb_build_array(b.language))
            and g.window_start <= now() and g.window_end > now()) as valid_grant,
        exists(select 1 from bridge_qc_cases q
          where q.title_id = b.id and q.status = 'PASSED'
            and q.reviewer_findings->0->>'masterKey' = b.master_key
            and q.reviewer_findings->0->>'posterKey' = b.poster_key) as qc_approved,
        exists(select 1 from bridge_legal_cases lc
          join bridge_rights_grants rg on rg.id::text = lc.evidence->0->>'grantId'
          where lc.title_id = b.id and lc.status = 'APPROVED'
            and rg.title_id = b.id and rg.status = 'VALID'
            and rg.territories @> '["WORLDWIDE"]'::jsonb
            and rg.languages @> jsonb_build_array(b.language)
            and rg.window_start <= now() and rg.window_end > now()) as legal_approved,
        g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status,
        l.published,
        req.action as request_action, req.created_at as request_at, req.metadata as request_metadata
      from bridge_titles b
      left join bridge_title_gate_certifications g on g.title_id = b.id
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      left join lateral (
        select a.action, a.created_at, a.metadata from bridge_audit_logs a
        where a.entity_type = 'bridge_title' and a.entity_id = b.id
          and a.action in ('loop.publish_requested', 'loop.publish_request_rejected', 'distribution.authorize_loop')
        order by a.created_at desc limit 1
      ) req on true
      where b.id = ${data.titleId} limit 1`;
    const checklist = buildPublishChecklist({
      hasMaster: Boolean(row?.master_key),
      hasPoster: Boolean(row?.poster_key),
      metadataComplete: Boolean(row?.synopsis && row?.language && row?.runtime_minutes),
      licenseStatus: row?.license_status ?? null,
      validGrant: Boolean(row?.valid_grant),
      legalApproved: Boolean(row?.legal_approved),
      qcApproved: Boolean(row?.qc_approved),
      ottStatus: row?.ott_preparation_status ?? null,
      packagingStatus: row?.packaging_status ?? null,
      curationStatus: row?.curation_status ?? null,
      deliveryStatus: row?.delivery_status ?? null,
    }, actor.internalRole ? "internal" : "owner");
    let requestStatus: "NONE" | "PENDING" | "REJECTED" | "APPROVED" = "NONE";
    let rejectionReason: string | null = null;
    if (row?.request_action === "loop.publish_requested") requestStatus = "PENDING";
    if (row?.request_action === "loop.publish_request_rejected") {
      requestStatus = "REJECTED";
      try { rejectionReason = (JSON.parse(row.request_metadata || "{}") as { reason?: string }).reason ?? null; } catch { rejectionReason = null; }
    }
    if (row?.request_action === "distribution.authorize_loop" || row?.published) requestStatus = "APPROVED";
    return {
      titleId: title.id,
      titleName: title.name,
      slug: title.slug,
      status: title.status,
      licenseStatus: row?.license_status ?? null,
      published: Boolean(row?.published),
      checklist,
      ownerReady: checklist.filter((item) => item.actor === "owner").every((item) => item.done),
      allReady: checklist.every((item) => item.done),
      requestStatus,
      rejectionReason,
      requestedAt: iso(row?.request_at ?? null),
    };
  });

/**
 * Owner-safe gate booleans for status chips, from the same predicates as
 * the Publish to Loop checklist. Separate from getTitleWorkflow so that
 * endpoint never queries restricted legal/QC data for ordinary readers;
 * this returns booleans only, to the title owner or internal staff.
 */
export const getTitleGateSummary = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const [title] = await sql<{ owner_user_id: string }>`
      select owner_user_id from bridge_titles where id = ${data.titleId} limit 1`;
    const isOwner =
      !actor.internalRole &&
      ["studio", "independent_creator"].includes(actor.accountType) &&
      title?.owner_user_id === actor.userId;
    if (!title || (!actor.internalRole && !isOwner)) throw new Error("Not found");
    const [row] = await sql<{
      qc_current: boolean; legal_approved: boolean; valid_grant: boolean;
      licence_accepted: boolean; licence_proposed: boolean; published: boolean | null;
      ott_preparation_status: string | null; packaging_status: string | null;
      curation_status: string | null; delivery_status: string | null;
    }>`select
        exists(select 1 from bridge_qc_cases q
          where q.title_id = b.id and q.status = 'PASSED'
            and q.reviewer_findings->0->>'masterKey' = b.master_key
            and q.reviewer_findings->0->>'posterKey' = b.poster_key) as qc_current,
        exists(select 1 from bridge_legal_cases lc
          join bridge_rights_grants rg on rg.id::text = lc.evidence->0->>'grantId'
          where lc.title_id = b.id and lc.status = 'APPROVED'
            and rg.title_id = b.id and rg.status = 'VALID'
            and rg.territories @> '["WORLDWIDE"]'::jsonb
            and rg.languages @> jsonb_build_array(b.language)
            and rg.window_start <= now() and rg.window_end > now()) as legal_approved,
        exists(select 1 from bridge_rights_grants g
          where g.title_id = b.id and g.status = 'VALID'
            and g.territories @> '["WORLDWIDE"]'::jsonb
            and (b.language is null or g.languages @> jsonb_build_array(b.language))
            and g.window_start <= now() and g.window_end > now()) as valid_grant,
        exists(select 1 from bridge_title_licenses l
          where l.title_id = b.id and l.owner_user_id = b.owner_user_id
            and l.status in ('OWNER_ACCEPTED','APPROVED','AUTHORIZED')) as licence_accepted,
        exists(select 1 from bridge_title_licenses l
          where l.title_id = b.id and l.owner_user_id = b.owner_user_id
            and l.status = 'PENDING_OWNER_ACCEPTANCE') as licence_proposed,
        g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status,
        (lt.published and p.window_start <= now() and p.window_end > now()) as published
      from bridge_titles b
      left join bridge_title_gate_certifications g on g.title_id = b.id
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles lt on lt.id = p.loop_title_id
      where b.id = ${data.titleId} limit 1`;
    return {
      qcCurrent: Boolean(row?.qc_current),
      legalApproved: Boolean(row?.legal_approved),
      validGrant: Boolean(row?.valid_grant),
      licenceAccepted: Boolean(row?.licence_accepted),
      licenceProposed: Boolean(row?.licence_proposed),
      published: Boolean(row?.published),
      ottReady: row?.ott_preparation_status === "READY",
      packagingComplete: row?.packaging_status === "COMPLETE",
      curationApproved: row?.curation_status === "APPROVED",
      deliveryReady: row?.delivery_status === "READY",
    };
  });

/**
 * Internal (Super Admin / staff) view of the same publish gates the owner
 * sees, built from the identical predicates via buildPublishChecklist so
 * both views always agree. Read-only; certification actions live in
 * setBuyerPublicationGate (admin-workstations) and the Business desk.
 */
export const getTitlePublishGates = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.internalRole) throw new Error("Not found");
    const sql = await getSql();
    const [row] = await sql<{
      name: string; slug: string; status: string;
      master_key: string | null; poster_key: string | null; synopsis: string;
      language: string; runtime_minutes: number | null;
      license_status: string | null; valid_grant: boolean; qc_approved: boolean;
      legal_approved: boolean; ott_preparation_status: string | null;
      packaging_status: string | null; curation_status: string | null;
      delivery_status: string | null; published: boolean | null;
    }>`
      select b.name, b.slug, b.status, b.master_key, b.poster_key, b.synopsis,
        b.language, b.runtime_minutes,
        (select l.status from bridge_title_licenses l
          where l.title_id = b.id and l.owner_user_id = b.owner_user_id
          order by l.created_at desc limit 1) as license_status,
        exists(select 1 from bridge_rights_grants g
          where g.title_id = b.id and g.status = 'VALID'
            and g.territories @> '["WORLDWIDE"]'::jsonb
            and (b.language is null or g.languages @> jsonb_build_array(b.language))
            and g.window_start <= now() and g.window_end > now()) as valid_grant,
        exists(select 1 from bridge_qc_cases q
          where q.title_id = b.id and q.status = 'PASSED'
            and q.reviewer_findings->0->>'masterKey' = b.master_key
            and q.reviewer_findings->0->>'posterKey' = b.poster_key) as qc_approved,
        exists(select 1 from bridge_legal_cases lc
          join bridge_rights_grants rg on rg.id::text = lc.evidence->0->>'grantId'
          where lc.title_id = b.id and lc.status = 'APPROVED'
            and rg.title_id = b.id and rg.status = 'VALID'
            and rg.territories @> '["WORLDWIDE"]'::jsonb
            and rg.languages @> jsonb_build_array(b.language)
            and rg.window_start <= now() and rg.window_end > now()) as legal_approved,
        g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status,
        (l.published and p.window_start <= now() and p.window_end > now()) as published
      from bridge_titles b
      left join bridge_title_gate_certifications g on g.title_id = b.id
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join loop_titles l on l.id = p.loop_title_id
      where b.id = ${data.titleId} limit 1`;
    if (!row) throw new Error("Title not found");
    const checklist = buildPublishChecklist({
      hasMaster: Boolean(row.master_key),
      hasPoster: Boolean(row.poster_key),
      metadataComplete: Boolean(row.synopsis && row.language && row.runtime_minutes),
      licenseStatus: row.license_status,
      validGrant: Boolean(row.valid_grant),
      legalApproved: Boolean(row.legal_approved),
      qcApproved: Boolean(row.qc_approved),
      ottStatus: row.ott_preparation_status,
      packagingStatus: row.packaging_status,
      curationStatus: row.curation_status,
      deliveryStatus: row.delivery_status,
    });
    return {
      titleId: data.titleId,
      titleName: row.name,
      slug: row.slug,
      status: row.status,
      licenseStatus: row.license_status,
      published: Boolean(row.published),
      checklist,
      allReady: checklist.every((item) => item.done),
      certifications: {
        ott: row.ott_preparation_status,
        packaging: row.packaging_status,
        curation: row.curation_status,
        delivery: row.delivery_status,
      },
    };
  });

export const requestLoopPublication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), note: z.string().trim().max(1000).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const title = await requireOwnTitle(sql, actor, data.titleId);
    const [latest] = await sql<{ action: string }>`
      select action from bridge_audit_logs
      where entity_type = 'bridge_title' and entity_id = ${data.titleId}
        and action in ('loop.publish_requested', 'loop.publish_request_rejected', 'distribution.authorize_loop')
      order by created_at desc limit 1`;
    if (latest?.action === "loop.publish_requested")
      return { ok: true, status: "PENDING" as const, alreadyRequested: true };
    await writeAudit({
      actorUserId: actor.userId,
      action: "loop.publish_requested",
      entityType: "bridge_title",
      entityId: title.id,
      metadata: { note: data.note ?? null, titleName: title.name },
    });
    return { ok: true, status: "PENDING" as const, alreadyRequested: false };
  });

export const listLoopPublishRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");
    const sql = await getSql();
    const rows = await sql<{
      title_id: string; title_name: string; slug: string; status: string;
      requested_by: string; requested_at: string | Date; metadata: string | null;
    }>`
      select distinct on (a.entity_id)
        a.entity_id as title_id, b.name as title_name, b.slug, b.status,
        a.actor_user_id as requested_by, a.created_at as requested_at, a.metadata
      from bridge_audit_logs a
      join bridge_titles b on b.id = a.entity_id
      where a.entity_type = 'bridge_title' and a.action = 'loop.publish_requested'
        and not exists (
          select 1 from bridge_audit_logs later
          where later.entity_type = 'bridge_title' and later.entity_id = a.entity_id
            and later.action in ('loop.publish_request_rejected', 'distribution.authorize_loop')
            and later.created_at > a.created_at
        )
      order by a.entity_id, a.created_at desc
      limit 100`;
    return {
      requests: rows.map((row) => {
        let note: string | null = null;
        try { note = (JSON.parse(row.metadata || "{}") as { note?: string }).note ?? null; } catch { note = null; }
        return {
          titleId: row.title_id,
          titleName: row.title_name,
          slug: row.slug,
          status: row.status,
          requestedBy: row.requested_by,
          requestedAt: iso(row.requested_at),
          note,
        };
      }),
    };
  });

export const rejectLoopPublishRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), reason: z.string().trim().min(4).max(1000) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");
    const sql = await getSql();
    const [title] = await sql<{ id: string; owner_user_id: string; name: string }>`
      select id, owner_user_id, name from bridge_titles where id = ${data.titleId} limit 1`;
    if (!title) throw new Error("Title not found");
    await writeAudit({
      actorUserId: actor.userId,
      action: "loop.publish_request_rejected",
      entityType: "bridge_title",
      entityId: title.id,
      metadata: { reason: data.reason },
    });
    await sql`insert into bridge_notifications(
        event_key, recipient_user_id, category, title, message, target_path, source_type, source_id
      ) values (
        ${"loop-publish-rejected:" + title.id + ":" + Date.now()}, ${title.owner_user_id}, 'PUBLISHING',
        'Loop publish request needs changes', ${data.reason},
        ${"/title/" + title.id}, 'bridge_title', ${title.id}
      ) on conflict (event_key) do nothing`;
    return { ok: true, status: "REJECTED" as const };
  });
