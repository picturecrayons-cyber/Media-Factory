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
import { isStandardDigitalTvodSchedule } from "./workflow-policy";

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
    termType?: "FIXED_TERM" | "PERPETUAL" | null;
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
  if (!rightsRequest || !rightsRequest.windowStart ||
      (rightsRequest.termType !== "PERPETUAL" && !rightsRequest.windowEnd) ||
      rightsRequest.territories.length!==1 || rightsRequest.territories[0]!=="WORLDWIDE" ||
      rightsRequest.exploitationModels.length!==1 || rightsRequest.exploitationModels[0]!=="TVOD")
    reasons.push("Loop requires WORLDWIDE TVOD and a term matching the approved title licence.");
  if (rightsRequest && (
    rightsRequest.languages.length !== 1 ||
    rightsRequest.languages[0].trim().toLocaleLowerCase("en") !== title.language.trim().toLocaleLowerCase("en")
  ))
    reasons.push("Loop authorization language must be exactly the title's recorded original language.");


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
      select g.id, g.status, g.territories, g.languages, g.media, g.window_start, g.window_end, g.exclusivity,
        (select l.approved_term_type from bridge_title_licenses l
          where l.rights_grant_id=g.id and l.status in ('APPROVED','AUTHORIZED')
            and l.approved_term_type in ('FIXED_TERM','PERPETUAL')
          order by l.approved_at desc limit 1) as term_type
      from bridge_rights_grants g
      where g.title_id = ${titleId}
        and g.status = 'VALID'
      order by g.created_at desc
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
  const rightsShare = Number(commercialTerms?.rightsOwnerSharePct);
  const distributorShare = Number(commercialTerms?.distributorSharePct);
  if (
    !Number.isFinite(rightsShare) || !Number.isFinite(distributorShare) ||
    rightsShare < 0 || distributorShare < 0 || rightsShare + distributorShare !== 100 ||
    commercialTerms?.exploitationModel !== "TVOD" ||
    typeof commercialTerms?.agreementVersion !== "string" || commercialTerms.agreementVersion.trim().length < 8
  )
    reasons.push("Title-specific approved TVOD commercial terms must be recorded and total 100%.");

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
      select g.id, g.status, g.territories, g.languages, g.media, g.window_start, g.window_end, g.exclusivity,
        (select l.approved_term_type from bridge_title_licenses l
          where l.rights_grant_id=g.id and l.status in ('APPROVED','AUTHORIZED')
            and l.approved_term_type in ('FIXED_TERM','PERPETUAL')
          order by l.approved_at desc limit 1) as term_type
      from bridge_rights_grants g
      where g.title_id = ${data.bridgeTitleId} and g.status = 'VALID'
        and g.window_start is not null
        and (g.window_end is not null or exists (
          select 1 from bridge_title_licenses l where l.rights_grant_id=g.id
            and l.status in ('APPROVED','AUTHORIZED') and l.approved_term_type='PERPETUAL'
            and l.expires_at is null
        ))
      order by g.created_at desc
    `;

    let request: {
      destination: "CRAYONS_LOOP";
      territories: string[];
      languages: string[];
      exploitationModels: string[];
      windowStart: string;
      windowEnd: string | null;
      termType: "FIXED_TERM" | "PERPETUAL";
    } | null = null;

    for (const grant of grants) {
      const candidate = {
        destination: "CRAYONS_LOOP" as const,
        territories: ["WORLDWIDE"],
        languages: [title.language],
        exploitationModels: ["TVOD"],
        windowStart: iso(grant.window_start)!,
        windowEnd: iso(grant.window_end),
        termType: grant.term_type as "FIXED_TERM" | "PERPETUAL",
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
      legal_grant_ids: string[] | null;
      publication_term_type: "FIXED_TERM" | "PERPETUAL" | null;
      ott_preparation_status: string | null;
      packaging_status: string | null;
      curation_status: string | null;
      delivery_status: string | null;
    }>`
      select b.id, b.slug, b.name, b.status, b.language, b.master_key, b.poster_key,
             b.synopsis, b.year, b.runtime_minutes,
             p.loop_title_id, p.authorization_status, p.window_start, p.window_end,
             p.territories, p.languages, p.exploitation_models,
             tl.approved_term_type as publication_term_type,
             l.status as loop_status, l.listed, l.published, l.playback_path,
             exists(
               select 1 from bridge_qc_cases q
               where q.title_id=b.id and q.status='PASSED'
                 and q.reviewer_findings->0->>'masterKey'=b.master_key
                 and q.reviewer_findings->0->>'posterKey'=b.poster_key
             ) as qc_approved,
             coalesce((
               select jsonb_agg(lc.evidence->0->>'grantId')
               from bridge_legal_cases lc
               where lc.title_id=b.id and lc.status='APPROVED'
             ), '[]'::jsonb) as legal_grant_ids,
             g.ott_preparation_status, g.packaging_status, g.curation_status, g.delivery_status
      from bridge_titles b
      left join bridge_loop_publications p on p.bridge_title_id = b.id
      left join bridge_title_licenses tl on tl.id = p.title_license_id
      left join loop_titles l on l.id = p.loop_title_id
      left join bridge_title_gate_certifications g on g.title_id = b.id
      order by b.updated_at desc
      limit 200
    `;

    const grants = await sql<BridgeRightsGrant & { title_id: string; evidence: Array<{ commercialTerms?: CommercialTermsSummary }> | null }>`
      select g.id, g.title_id, g.status, g.territories, g.languages, g.media, g.window_start, g.window_end, g.exclusivity, g.evidence,
        (select l.approved_term_type from bridge_title_licenses l
          where l.rights_grant_id=g.id and l.status in ('APPROVED','AUTHORIZED')
            and l.approved_term_type in ('FIXED_TERM','PERPETUAL')
          order by l.approved_at desc limit 1) as term_type
      from bridge_rights_grants g where g.status = 'VALID'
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
                termType: r.publication_term_type,
              },
            )
          : null;
        const legalGrantIds = Array.isArray(r.legal_grant_ids) ? r.legal_grant_ids : [];
        const legalApproved = Boolean(coveringGrant && legalGrantIds.includes(coveringGrant.id));
        const commercialTerms = grants.find((grant) => grant.id === coveringGrant?.id)?.evidence?.[0]?.commercialTerms;
        const rightsShare = Number(commercialTerms?.rightsOwnerSharePct);
        const distributorShare = Number(commercialTerms?.distributorSharePct);
        const commercialTermsValid =
          Number.isFinite(rightsShare) && Number.isFinite(distributorShare) &&
          rightsShare >= 0 && distributorShare >= 0 && rightsShare + distributorShare === 100 &&
          commercialTerms?.exploitationModel === "TVOD" &&
          typeof commercialTerms?.agreementVersion === "string" &&
          commercialTerms.agreementVersion.trim().length >= 8;
        const gatesReady =
          r.ott_preparation_status === "READY" &&
          r.packaging_status === "COMPLETE" &&
          r.curation_status === "APPROVED" &&
          r.delivery_status === "READY";
        const publicationWindowEnded = Boolean(
          r.window_end && new Date(r.window_end).getTime() <= Date.now(),
        );
        const publicationWindowOpen = Boolean(
          r.window_start && new Date(r.window_start).getTime() <= Date.now() &&
          (r.publication_term_type === "PERPETUAL"
            ? r.window_end === null
            : r.publication_term_type === "FIXED_TERM" && r.window_end !== null &&
              new Date(r.window_end).getTime() > Date.now()),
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
        if (!coveringGrant)
          blockers.push("A matching rights grant and explicit publication dimensions are required");
        if (!publicationWindowOpen)
          blockers.push(publicationWindowEnded ? "The Loop publication window has expired" : "An active Loop publication window is required");
        if (!r.qc_approved) blockers.push("QC approval for the current master and artwork is required");
        if (!legalApproved) blockers.push("Legal approval must reference the active rights grant");
        if (!commercialTermsValid) blockers.push("Title-specific approved TVOD commercial terms are missing or do not total 100%");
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

    return (await getSql()).transaction(async (sql) => {
      await sql`select id from bridge_titles where id=${data.bridgeTitleId} for update`;
      const [activeLicense] = await sql<{
        id: string; rights_grant_id: string; status: string; effective_at: string | Date;
        expires_at: string | Date | null; owner_user_id: string; exclusivity: string;
        rights_owner_share_percent: number | string | null;
        distributor_share_percent: number | string | null;
        approved_rights_model: string; approved_term_type: string;
        approved_third_party_distribution_policy: string; agreement_document_id: string;
        agreement_version: string;
        master_agreement_id: string | null;
        agreement_schedule_id: string | null;
      }>`select id,rights_grant_id,status,effective_at,expires_at,owner_user_id,exclusivity,
          rights_owner_share_percent,distributor_share_percent,approved_rights_model,
          approved_term_type,approved_third_party_distribution_policy,agreement_document_id,agreement_version,
          master_agreement_id,agreement_schedule_id
        from bridge_title_licenses
        where title_id=${data.bridgeTitleId} and status in ('APPROVED','AUTHORIZED')
          and owner_accepted_at is not null and approved_at is not null and approved_by is not null
          and agreement_document_id is not null
          and approved_rights_model='DIGITAL_NON_EXCLUSIVE'
          and approved_term_type in ('FIXED_TERM','PERPETUAL')
          and approved_third_party_distribution_policy='BRIDGE_APPROVAL_REQUIRED'
          and exclusivity='NON_EXCLUSIVE'
          and effective_at <= now()
          and (
            (approved_term_type='FIXED_TERM' and expires_at is not null and expires_at > now())
            or (approved_term_type='PERPETUAL' and expires_at is null)
          )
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
      const [approvedGrant] = await sql<{
        status: string;
        territories: string[] | null;
        languages: string[] | null;
        media: string[] | null;
        window_start: string | Date | null;
        window_end: string | Date | null;
        evidence: Array<{ agreementReference?: string; ownershipReference?: string; commercialTerms?: CommercialTermsSummary }> | null;
      }>`select status,territories,languages,media,window_start,window_end,evidence
        from bridge_rights_grants
        where id=${activeLicense.rights_grant_id} and title_id=${data.bridgeTitleId}
        for update`;
      if (!approvedGrant || approvedGrant.status !== "VALID")
        throw new Error("The title-specific rights grant must remain VALID.");
      const publicationStart = iso(activeLicense.effective_at);
      const publicationEnd = iso(activeLicense.expires_at);
      const [titleScope] = await sql<{ language: string | null }>`select language from bridge_titles where id=${data.bridgeTitleId}`;
      const originalLanguage = titleScope?.language;
      if (!originalLanguage) throw new Error("The title's recorded original language is required.");
      const territories: string[] = ["WORLDWIDE"];
      const languages: string[] = [originalLanguage];
      const exploitationModels: string[] = ["TVOD"];
      const accessTier = "TVOD" as const;
      if (!publicationStart || (activeLicense.approved_term_type === "FIXED_TERM" && !publicationEnd))
        throw new Error("The approved Bridge licence has no valid destination term.");
      const sameInstant = (left: string | Date | null, right: string | null) => {
        if (!left && !right) return true;
        return Boolean(left && right && new Date(left).getTime() === new Date(right).getTime());
      };
      if (
        !sameInstant(approvedGrant.window_start, publicationStart) ||
        !sameInstant(approvedGrant.window_end, publicationEnd) ||
        !(approvedGrant.territories || []).includes("WORLDWIDE") ||
        !(approvedGrant.languages || []).includes(originalLanguage) ||
        !(approvedGrant.media || []).includes("TVOD")
      )
        throw new Error("The approved rights grant must cover the title's original language, worldwide territory, TVOD and the exact Bridge licence term.");
      const preflight = await verifyDistributionPreflight(sql, data.bridgeTitleId, {
        destination: data.destination,
        territories,
        languages,
        exploitationModels,
        windowStart: publicationStart,
        windowEnd: publicationEnd,
        termType: activeLicense.approved_term_type as "FIXED_TERM" | "PERPETUAL",
      });
      if (!preflight.eligible || !preflight.title) {
        throw new Error(`Distribution Authorization Blocked: ${preflight.reasons.join(" · ")}`);
      }
      if (preflight.rightsGrantId !== activeLicense.rights_grant_id) {
        throw new Error("Publication rights grant does not match the approved title licence.");
      }
      if (
        new Date(activeLicense.effective_at).toISOString() !== new Date(publicationStart).toISOString() ||
        (activeLicense.approved_term_type === "PERPETUAL"
          ? publicationEnd !== null
          : !publicationEnd || !activeLicense.expires_at ||
            new Date(activeLicense.expires_at).toISOString() !== new Date(publicationEnd).toISOString())
      ) {
        throw new Error("Loop destination window must exactly match the owner-accepted Bridge licence term.");
      }
      const rightsShare = Number(activeLicense.rights_owner_share_percent);
      const distributorShare = Number(activeLicense.distributor_share_percent);
      if (
        !Number.isFinite(rightsShare) || !Number.isFinite(distributorShare) ||
        rightsShare < 0 || distributorShare < 0 || rightsShare + distributorShare !== 100 ||
        Number(preflight.commercialTerms?.rightsOwnerSharePct) !== rightsShare ||
        Number(preflight.commercialTerms?.distributorSharePct) !== distributorShare ||
        preflight.commercialTerms?.exploitationModel !== "TVOD" ||
        typeof activeLicense.agreement_version !== "string" ||
        preflight.commercialTerms?.agreementVersion !== activeLicense.agreement_version
      ) {
        throw new Error("Approved title licence and Bridge grant must match the title-specific TVOD commercial terms.");
      }
      const title = preflight.title;
      if (activeLicense.master_agreement_id && activeLicense.agreement_schedule_id) {
        const [schedule] = await sql<{
          master_agreement_id: string;
          title_id: string;
          owner_user_id: string;
          schedule_version: string;
          schedule_reference: string;
          executed_document_id: string;
          ownership_evidence_document_id: string;
          rights_holder_share_percent: number | string;
          loop_share_percent: number | string;
          territories: string[];
          languages: string[];
          media: string[];
          exclusivity: string;
          effective_at: string | Date;
          expires_at: string | Date;
          status: string;
          owner_accepted_at: string | Date | null;
          legal_reviewed_at: string | Date | null;
          master_status: string;
          master_legal_reviewed_at: string | Date | null;
          master_effective_at: string | Date;
          master_expires_at: string | Date | null;
        }>`select s.master_agreement_id,s.title_id,s.owner_user_id,s.schedule_version,s.schedule_reference,s.executed_document_id,s.ownership_evidence_document_id,
            s.rights_holder_share_percent,s.loop_share_percent,s.territories,s.languages,s.media,s.exclusivity,
            s.effective_at,s.expires_at,s.status,s.owner_accepted_at,s.legal_reviewed_at,
            ma.status as master_status,ma.legal_reviewed_at as master_legal_reviewed_at,
            ma.effective_at as master_effective_at,ma.expires_at as master_expires_at
          from bridge_master_agreement_schedules s
          join bridge_master_agreements ma on ma.id=s.master_agreement_id
          where s.id=${activeLicense.agreement_schedule_id}
            and s.master_agreement_id=${activeLicense.master_agreement_id}
            and s.title_id=${data.bridgeTitleId}
            and s.owner_user_id=${activeLicense.owner_user_id}
            and s.status='ACTIVE'
            and s.owner_accepted_at is not null
            and s.legal_reviewed_at is not null
            and ma.status='EXECUTED'
            and ma.legal_reviewed_at is not null
            and (ma.expires_at is null or ma.expires_at > now())
            and exists (
              select 1 from bridge_creator_documents d
              where d.id=s.executed_document_id and d.status='VERIFIED' and d.revoked_at is null
            )
            and exists (
              select 1 from bridge_creator_documents d
              where d.id=s.ownership_evidence_document_id and d.status='VERIFIED' and d.revoked_at is null
            )
            and exists (
              select 1 from bridge_title_document_links dl
              where dl.title_id=s.title_id and dl.document_id=s.executed_document_id
                and dl.evidence_type in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
            )
            and exists (
              select 1 from bridge_title_document_links dl
              where dl.title_id=s.title_id and dl.document_id=s.ownership_evidence_document_id
                and dl.evidence_type in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
            )
          limit 1 for update of s,ma`;
        if (
          !schedule ||
          schedule.schedule_version !== activeLicense.agreement_version ||
          schedule.executed_document_id !== activeLicense.agreement_document_id ||
          Number(schedule.rights_holder_share_percent) !== Number(activeLicense.rights_owner_share_percent) ||
          Number(schedule.loop_share_percent) !== Number(activeLicense.distributor_share_percent) ||
          new Date(schedule.effective_at).getTime() !== new Date(activeLicense.effective_at).getTime() ||
          !activeLicense.expires_at ||
          new Date(schedule.expires_at).getTime() !== new Date(activeLicense.expires_at).getTime() ||
          new Date(schedule.effective_at).getTime() < new Date(schedule.master_effective_at).getTime() ||
          (schedule.master_expires_at && new Date(schedule.expires_at).getTime() > new Date(schedule.master_expires_at).getTime()) ||
          JSON.stringify([...schedule.territories].sort()) !== JSON.stringify([...(approvedGrant.territories ?? [])].sort()) ||
          JSON.stringify([...schedule.languages].sort()) !== JSON.stringify([...(approvedGrant.languages ?? [])].sort()) ||
          !(approvedGrant.evidence || []).some((entry) =>
            entry.agreementReference === schedule.schedule_reference &&
            entry.ownershipReference === schedule.ownership_evidence_document_id
          ) ||
          !isStandardDigitalTvodSchedule(schedule, title.language)
        ) {
          throw new Error("The executed master agreement and accepted title schedule must still match the approved 50:50 five-year original-language TVOD licence.");
        }
      }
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
          'approved', true, true, false, ${accessTier}, now()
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
          ${randomUUID()}, ${title.id}, ${loopTitleId}, 'authorized', ${territories}, ${languages},
          ${exploitationModels}, ${publicationStart}, ${publicationEnd},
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
          ${JSON.stringify({accessTier:accessTier,commercialTerms:preflight.commercialTerms || null})}::jsonb,
          'AUTHORIZED',${actor.userId},now(),'REVENUE_SHARE','NON_EXCLUSIVE',${distributorShare}
        ) returning id`;
      if (!destinationPackage?.id) throw new Error("Authorized Loop destination package was not created.");
      // Title licence approval remains distinct from each destination authorization.
      const [owner] = await sql<{ owner_user_id: string }>`select owner_user_id from bridge_titles where id=${title.id}`;
      await sql`insert into bridge_notifications(
        event_key,recipient_user_id,category,title,message,target_path,source_type,source_id
      ) values (
        ${`title-license:${activeLicense.id}:destination:CRAYONS_LOOP:authorized:v1`},${owner.owner_user_id},'LICENSING',
        ${`Your title is licensed to Crayons Loop: ${title.name}`},
        ${`Bridge authorized Crayons Loop. Digital TVOD, non-exclusive, ${rightsShare}% rights-holder share / ${distributorShare}% Loop commission, worldwide, ${languages.join(", ")}; effective ${publicationStart}${publicationEnd ? ` to ${publicationEnd}` : " with no scheduled expiry (perpetual term)"}.`},
        ${`/title/${title.id}?tab=licensing`},'bridge_title',${title.id}
      ) on conflict(event_key) do nothing`;
      await writeAudit({
        actorUserId: actor.userId, action: "distribution.authorize_loop",
        entityType: "bridge_title", entityId: title.id,
        metadata: { destination:"CRAYONS_LOOP",loopTitleId,rightsGrantId:preflight.rightsGrantId,
          titleLicenseId:activeLicense.id,territories,languages,
          exploitationModels,windowStart:publicationStart,windowEnd:publicationEnd },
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
