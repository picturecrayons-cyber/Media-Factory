import { randomBytes } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { parseSingleByteRange, verifyLoopMediaSignature } from "@/lib/bridge/loop-media-auth";
import { findCoveringRightsGrant } from "@/lib/bridge/rights-coverage";
import {
  fetchObjectResponse,
  listObjectsByPrefix,
  signDownload,
  verifyObject,
} from "@/lib/bridge/oci-object-storage.server";
import {
  parseSignedEntitlementExpiry,
  parObjectMatchesAsset,
  parResponseContentTypeOverride,
  parTtlSeconds,
  wantsParRedirect,
  withParContentTypeOverride,
} from "@/lib/bridge/loop-media-delivery";
import { bridgeEnv } from "@/lib/bridge/env";
import {
  assetObjectKey,
  isPublicTrailerAsset,
  isSuitableStreamingAsset,
  probeErrorStatus,
  rankStreamingCopyObjects,
  streamingProbePlan,
  streamingCopyProbeKeys,
  streamingCopyProbePrefixes,
  isPublishableAsset,
  isStreamingQuality,
  pickStreamingAsset,
  shouldRegisterProbedStreamingAsset,
  streamingAssetMbps,
  streamingAssetQuality,
  STREAMING_COPY_SMOOTH_MAX_MBPS,
  isReferencedArchivedAsset,
  publishObjectKey,
} from "@/lib/bridge/asset-provenance";
import type {
  StreamingQuality,
  StreamingQualityBand,
} from "@/lib/bridge/asset-provenance";
import {
  POSTER_DERIVATIVE_MAX_INPUT_BYTES,
  BACKDROP_DERIVATIVE_WIDTH,
  POSTER_DERIVATIVE_WIDTH,
  derivePosterJpeg,
  isDerivablePosterType,
  posterDerivativeCache,
  posterDerivativeCacheKey,
  shouldDerivePoster,
} from "@/lib/bridge/poster-derivative";

type MediaRole = "MASTER" | "POSTER" | "BACKDROP" | "TRAILER";

type MediaRequest = {
  loopTitleId: string;
  bridgeTitleId: string;
  role: MediaRole;
  userId: string | null;
  territory: string;
  // Signed Loop claims forwarded by the Loop proxy: token expiry and,
  // for MASTER, the rental expiry Loop verified before minting.
  exp?: number;
  entitlementExpiresAt?: string | number | null;
  // Signed rendition quality for MASTER playback (quality ladder,
  // 2026-12-27). Absent means "auto" (smooth ≤4 Mbps preference);
  // validated below and rejected for every non-MASTER role.
  quality?: StreamingQuality;
};

function covers(values: unknown, expected: string, wildcards: string[] = []) {
  if (!Array.isArray(values)) return false;
  const set = new Set(values.filter((v): v is string => typeof v === "string").map((v) => v.trim().toUpperCase()));
  return set.has(expected.toUpperCase()) || wildcards.some((v) => set.has(v));
}

// Coming Soon slate: poster/trailer only may be served pre-rights for these
// titles so Loop can show trailers. MASTER is never served through this path;
// rent/watch still requires the full publication/rights/QC/legal gates below.
const COMING_SOON_SLUGS = new Set([
  "jananam-1947-pranayam-thudarunnu",
  "pranayam-1947",
  "malayalakkara-residency",
]);

function safeRole(value: unknown): value is MediaRole {
  return value === "MASTER" || value === "POSTER" || value === "BACKDROP" || value === "TRAILER";
}

export const Route = createFileRoute("/api/loop/media")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.BRIDGE_MEDIA_SHARED_SECRET?.trim();
        if (!secret) return Response.json({ error: "Media integration is not configured" }, { status: 503 });

        const timestamp = request.headers.get("x-bridge-timestamp") ?? "";
        const signature = request.headers.get("x-bridge-signature") ?? "";
        const rawBody = await request.text();
        if (!verifyLoopMediaSignature(rawBody, timestamp, signature, secret)) {
          return Response.json({ error: "Unauthorized media request" }, { status: 401 });
        }

        let input: MediaRequest;
        try {
          input = JSON.parse(rawBody) as MediaRequest;
        } catch {
          return Response.json({ error: "Invalid media request" }, { status: 400 });
        }
        if (
          !input || typeof input.loopTitleId !== "string" || input.loopTitleId.length > 128 ||
          typeof input.bridgeTitleId !== "string" || input.bridgeTitleId.length > 128 ||
          !safeRole(input.role) || !/^[A-Z]{2}$/.test(input.territory) ||
          (input.quality !== undefined &&
            (input.role !== "MASTER" || !isStreamingQuality(input.quality))) ||
          (input.role === "MASTER" && (typeof input.userId !== "string" || !input.userId))
        ) {
          return Response.json({ error: "Invalid media request" }, { status: 400 });
        }

        const range = parseSingleByteRange(request.headers.get("range"));
        if (range === undefined) return Response.json({ error: "Invalid byte range" }, { status: 416 });
        // Reason-only denial log (no ids/keys/secrets): silent 403/404
        // returns made the Jananam master failure invisible in runtime
        // logs while trailer delivery logged fine (2026-12-27).
        const deny = (status: number, error: string, reason: string) => {
          console.warn("[bridge] loop media denied", { role: input.role, reason });
          return Response.json({ error }, { status });
        };

        try {
          const sql = await getSql();
          // Coming Soon exception (poster/trailer only, allowlisted slugs):
          // skip publication/rights gates; asset verification below still
          // requires the exact recorded, storage-verified poster/trailer key.
          let comingSoonPosterKey: string | null = null;
          let isComingSoon = false;
          if (input.role === "POSTER" || input.role === "BACKDROP" || input.role === "TRAILER") {
            const csTitles = await sql<{ slug: string | null; poster_key: string | null }>`
              select slug, poster_key from bridge_titles
              where id = ${input.bridgeTitleId} and merged_into_title_id is null
              limit 1
            `;
            const csSlug = String(csTitles[0]?.slug || "").toLowerCase().trim();
            if (COMING_SOON_SLUGS.has(csSlug)) {
              isComingSoon = true;
              comingSoonPosterKey = csTitles[0]?.poster_key ?? null;
            }
          }
          const publications = isComingSoon ? [] : await sql<{
            authorization_status: string;
            window_start: string | Date | null;
            window_end: string | Date | null;
            territories: string[];
            languages: string[];
            exploitation_models: string[];
            revoked_at: string | Date | null;
            approved_at: string | Date | null;
            title_status: string;
            language: string;
            master_key: string | null;
            poster_key: string | null;
            runtime_minutes: number | null;
            owner_user_id: string | null;
            rights_grant_id: string | null;
            title_license_id: string | null;
          }>`
            select p.authorization_status, p.window_start, p.window_end, p.territories,
                   p.languages, p.exploitation_models, p.revoked_at, p.approved_at,
                   p.rights_grant_id, p.title_license_id,
                   t.status as title_status, t.language, t.master_key, t.poster_key, t.runtime_minutes, t.owner_user_id
            from bridge_loop_publications p
            join bridge_titles t on t.id = p.bridge_title_id
            where p.bridge_title_id = ${input.bridgeTitleId}
              and p.loop_title_id = ${input.loopTitleId}
              and t.merged_into_title_id is null
            limit 1
          `;
          const publication = (isComingSoon
            ? { master_key: null, poster_key: comingSoonPosterKey }
            : publications[0] ?? { master_key: null, poster_key: null }) as (typeof publications)[number];
          const now = Date.now();
          if (!isComingSoon) {
          if (
            !["AUTHORIZED", "LIVE"].includes(String(publication.authorization_status).toUpperCase()) ||
            !["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(String(publication.title_status).toUpperCase()) ||
            publication.revoked_at || !publication.approved_at ||
            !publication.window_start ||
            new Date(String(publication.window_start)).getTime() > now ||
            (publication.window_end && new Date(String(publication.window_end)).getTime() <= now)
          ) return deny(403, "Bridge publication is not active", "publication_inactive");

          if (
            !covers(publication.territories, input.territory, ["WORLDWIDE", "GLOBAL", "ALL", "*"]) ||
            !covers(publication.languages, publication.language, ["ALL", "*"]) ||
            !covers(publication.exploitation_models, "TVOD")
          ) return deny(403, "Publication does not authorize this territory or access model", "publication_scope");

          const grants = await sql<{
            id: string;
            status: string;
            territories: unknown;
            languages: unknown;
            media: unknown;
            window_start: string | Date | null;
            window_end: string | Date | null;
            exclusivity: string;
          }>`
            select id, status, territories, languages, media, window_start, window_end, exclusivity
            from bridge_rights_grants
            where title_id = ${input.bridgeTitleId} and status = 'VALID'
              and id = ${publication.rights_grant_id}
            order by created_at desc
          `;
          const grant = findCoveringRightsGrant(grants, {
            destination: "CRAYONS_LOOP",
            territories: [input.territory],
            languages: [publication.language],
            exploitationModels: ["TVOD"],
            windowStart: new Date(publication.window_start).toISOString(),
            windowEnd: publication.window_end ? new Date(publication.window_end).toISOString() : null,
          });
          if (!grant) return deny(403, "Current Bridge rights grant does not cover playback", "rights_grant");

          // One round-trip for every remaining gate: these were six
          // sequential queries and, with the Loop/Bridge function hops,
          // put ~5s before the first byte of playback (2026-12-20).
          // Same checks, same fail-closed result, one query.
          const gateRows = await sql<{
            license_ok: boolean;
            package_ok: boolean;
            qc_ok: boolean;
            legal_ok: boolean;
            agreement_ok: boolean;
            ownership_ok: boolean;
            ott_preparation_status: string | null;
            packaging_status: string | null;
            curation_status: string | null;
            delivery_status: string | null;
          }>`
            select
              exists (
                select 1 from bridge_title_licenses l
                join bridge_title_license_destinations d on d.license_id = l.id
                where l.id = ${publication.title_license_id}
                  and l.title_id = ${input.bridgeTitleId}
                  and l.rights_grant_id = ${grant.id}
                  and l.status in ('APPROVED','AUTHORIZED')
                  and l.owner_accepted_at is not null
                  and l.approved_at is not null and l.approved_by is not null
                  and l.agreement_document_id is not null
                  and l.approved_rights_model is not null
                  and l.approved_term_type is not null
                  and l.approved_third_party_distribution_policy is not null
                  and d.title_id = l.title_id and d.destination = 'CRAYONS_LOOP'
                  and d.status = 'AUTHORIZED' and d.authorized_at is not null and d.revoked_at is null
              ) as license_ok,
              exists (
                select 1 from bridge_destination_packages p
                where p.title_id = ${input.bridgeTitleId}
                  and p.destination = 'CRAYONS_LOOP'
                  and p.rights_grant_id = ${grant.id}
                  and p.readiness_state in ('AUTHORIZED','DELIVERED')
                  and p.authorized_by is not null and p.authorized_at is not null
              ) as package_ok,
              exists (
                select 1 from bridge_qc_cases q
                join bridge_destination_packages p on p.qc_case_id = q.id
                where p.title_id = ${input.bridgeTitleId}
                  and p.destination = 'CRAYONS_LOOP'
                  and p.rights_grant_id = ${grant.id}
                  and q.title_id = ${input.bridgeTitleId} and q.status = 'PASSED'
              ) as qc_ok,
              exists (
                select 1 from bridge_legal_cases l
                join bridge_destination_packages p on p.legal_case_id = l.id
                where p.title_id = ${input.bridgeTitleId}
                  and p.destination = 'CRAYONS_LOOP'
                  and p.rights_grant_id = ${grant.id}
                  and l.title_id = ${input.bridgeTitleId} and l.status = 'APPROVED'
              ) as legal_ok,
              exists (
                select 1 from bridge_legal_evidence_reviews r
                where r.title_id = ${input.bridgeTitleId}
                  and r.source_kind = 'creator_document'
                  and r.document_id = (
                    select l.agreement_document_id from bridge_title_licenses l
                    where l.id = ${publication.title_license_id}
                  )
                  and r.decision = 'ACCEPTED_AS_EVIDENCE'
              ) as agreement_ok,
              exists (
                select 1 from bridge_title_document_links dl
                join bridge_legal_evidence_reviews r
                  on r.title_id = dl.title_id and r.document_id = dl.document_id
                where dl.title_id = ${input.bridgeTitleId}
                  and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
                  and r.source_kind = 'creator_document'
                  and r.decision = 'ACCEPTED_AS_EVIDENCE'
              ) as ownership_ok,
              (select ott_preparation_status from bridge_title_gate_certifications
                where title_id = ${input.bridgeTitleId} limit 1) as ott_preparation_status,
              (select packaging_status from bridge_title_gate_certifications
                where title_id = ${input.bridgeTitleId} limit 1) as packaging_status,
              (select curation_status from bridge_title_gate_certifications
                where title_id = ${input.bridgeTitleId} limit 1) as curation_status,
              (select delivery_status from bridge_title_gate_certifications
                where title_id = ${input.bridgeTitleId} limit 1) as delivery_status
          `;
          const gate = gateRows[0];
          if (
            !gate?.license_ok || !gate?.package_ok || !gate?.qc_ok || !gate?.legal_ok ||
            !gate?.agreement_ok || !gate?.ownership_ok ||
            gate?.ott_preparation_status !== "READY" ||
            gate?.packaging_status !== "COMPLETE" ||
            gate?.curation_status !== "APPROVED" ||
            gate?.delivery_status !== "READY"
          ) return deny(403, "Bridge QC, Legal or release certification is incomplete", "qc_legal_gate");
          }

          let entitlementExpiresAtMs: number | null = null;
          if (input.role === "MASTER") {
            // Loop verified auth, single-device claim and the active
            // ₹99 rental in the Loop Production DB before minting this
            // signed token (5-minute expiry, 60-second signature
            // window). Rechecking identity/entitlement in Bridge's
            // legacy loop_* tables read a stale copy after Loop moved
            // to its own production DB and silently 403'd entitled
            // playback before the streaming-rendition probe could
            // register the 1080p copy (Jananam, 2026-12-27).
            // Publication/rights/QC/legal/asset gates above and below
            // remain Bridge-authoritative. A signed rental expiry,
            // when Loop sends one, must still be active and caps PAR.
            if (
              input.entitlementExpiresAt !== undefined &&
              input.entitlementExpiresAt !== null
            ) {
              entitlementExpiresAtMs = parseSignedEntitlementExpiry(
                input.entitlementExpiresAt,
              );
              if (!entitlementExpiresAtMs) {
                return deny(403, "Active rental entitlement required", "signed_entitlement_expired");
              }
            }
          }

          type AssetRow = {
            id: string;
            kind?: string;
            s3_key: string;
            verified_object_key: string | null;
            storage_provider: string | null;
            storage_bucket: string | null;
            storage_verified_at: string | Date | null;
            checksum_sha256: string | null;
            byte_size: number | string | null;
            content_type: string | null;
            storage_business_state: string;
            restore_state: string;
            legal_hold: boolean;
            commercial_hold: boolean;
            archived_at: string | Date | null;
            created_by?: string;
            uploader_internal?: boolean;
          };
          let assetRows: AssetRow[];
          let streamingPreferred = false;
          if (input.role === "MASTER") {
            // Smooth playback first (0-cost, 2026-12-20): a suitable
            // streaming copy (or genuine full-film screener) at
            // 2.5-20 Mbps plays instead of the ~50 Mbps master, which
            // stuck on ordinary connections. Same gates above; the
            // master remains the fallback and is never replaced.
            const candidates = await sql<AssetRow>`
              select id, kind, s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, byte_size, content_type, storage_business_state, restore_state, legal_hold, commercial_hold, created_by,
                     exists (select 1 from bridge_profiles p where p.user_id = bridge_assets.created_by and p.internal_role is not null) as uploader_internal,
                     (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
              from bridge_assets
              where title_id = ${input.bridgeTitleId}
                and kind = 'streaming_copy'
                and byte_size > 0
                and (not (to_jsonb(bridge_assets) ? 'archived_at') or to_jsonb(bridge_assets)->>'archived_at' is null)
              order by created_at desc limit 20
            `;
            const trusted = candidates.filter(
              (row) =>
                row.created_by === publication.owner_user_id ||
                row.uploader_internal,
            );
            const requestedQuality: StreamingQuality = input.quality ?? "auto";
            const picked = pickStreamingAsset(
              trusted,
              publication.runtime_minutes,
              requestedQuality,
            );
            const pickedMbps = streamingAssetMbps(picked, publication.runtime_minutes);
            const pickedQuality = streamingAssetQuality(
              picked,
              publication.runtime_minutes,
            );
            // Probe when no copy is registered, when `auto` only has a
            // heavier-than-smooth copy (Jananam 1080p ~7.8 Mbps, still
            // buffering 2026-12-27: a smaller 720p/480p rendition
            // produced outside the uploader registers on the next
            // entitled play), or when the requested quality band is
            // not registered yet. Until a probed copy exists, the
            // picked fallback serves; gates above are unchanged.
            const needsRenditionProbe =
              !picked ||
              (requestedQuality === "auto"
                ? pickedMbps !== null && pickedMbps > STREAMING_COPY_SMOOTH_MAX_MBPS
                : pickedQuality !== requestedQuality);
            if (picked && !needsRenditionProbe) {
              console.info("[bridge] streaming rendition picked", {
                candidateRows: candidates.length,
                requestedQuality,
                quality: pickedQuality,
                byteSize: Number(picked.byte_size) || null,
              });
              assetRows = [picked];
              streamingPreferred = true;
            } else if (publication.owner_user_id && needsRenditionProbe) {
              // Rendition produced outside the Bridge uploader (founder
              // ffmpeg encode on Oracle, Jananam 1080p 2026-12-27) lands
              // in OCI without a bridge_assets row. All publication /
              // rights / QC / legal / entitlement gates above have
              // already passed, so HEAD-probe the exact deterministic
              // rendition keys, register a suitable copy (exact byte
              // size from OCI, owner as creator so the trusted check
              // passes next time), and prefer it over the ~50 Mbps
              // master. An existing row for the same key is never
              // resurrected, and any probe/registration failure falls
              // through to the master below.
              const probeBucket = bridgeEnv.ociBucket();
              const registeredRows: AssetRow[] = [];
              let probeListedCount = 0;
              let probeListingComplete = false;
              if (probeBucket) {
                // Exact keys first, then any rendition object listed
                // under the title-scoped prefixes (timestamped upload
                // names included), newest 1080p copy first.
                const listedObjects: Array<{ name: string; size: number }> = [];
                let listingComplete = true;
                for (const prefix of streamingCopyProbePrefixes(
                  publication.owner_user_id,
                  input.bridgeTitleId,
                  publication.master_key,
                )) {
                  try {
                    const listed = await listObjectsByPrefix(prefix, probeBucket, 100);
                    // A full page may be truncated: exact keys beyond it
                    // must still be HEAD-probed.
                    if (listed.length >= 100) listingComplete = false;
                    listedObjects.push(...rankStreamingCopyObjects(listed));
                  } catch (listError) {
                    listingComplete = false;
                    console.error("[bridge] streaming rendition listing failed", {
                      errorType:
                        listError instanceof Error ? listError.name : "unknown",
                      status: probeErrorStatus(listError),
                    });
                  }
                }
                // Listed objects register from the authenticated listing
                // size (no second HEAD); absent exact keys are skipped
                // when listing is complete instead of burning ~1s each
                // on 404 HEADs before playback (Jananam 720p, 2026-12-27).
                const rankedListed = rankStreamingCopyObjects(listedObjects);
                probeListedCount = rankedListed.length;
                probeListingComplete = listingComplete;
                const probePlan = streamingProbePlan(
                  streamingCopyProbeKeys(
                    publication.owner_user_id,
                    input.bridgeTitleId,
                    publication.master_key,
                  ),
                  rankedListed,
                  listingComplete,
                );
                // Bands already represented by trusted suitable rows;
                // the probe adds every missing suitable band (720p AND
                // 480p) in this one pass instead of breaking after the
                // first registration, so a smooth fallback exists.
                const representedQualities: (StreamingQualityBand | null)[] = trusted
                  .filter((row) =>
                    isSuitableStreamingAsset(row, publication.runtime_minutes),
                  )
                  .map((row) => streamingAssetQuality(row, publication.runtime_minutes));
                for (const { key: probeKey, listedByteSize } of probePlan) {
                  if (candidates.some((row) => row.s3_key === probeKey)) continue;
                  if (registeredRows.some((row) => row.s3_key === probeKey)) continue;
                  try {
                    const live = listedByteSize
                      ? { byteSize: listedByteSize }
                      : await verifyObject(probeKey, undefined, probeBucket);
                    const probeRow: AssetRow = {
                      id: randomBytes(16).toString("hex"),
                      kind: "streaming_copy",
                      s3_key: probeKey,
                      verified_object_key: null,
                      storage_provider: null,
                      storage_bucket: null,
                      storage_verified_at: null,
                      checksum_sha256: null,
                      byte_size: live.byteSize,
                      content_type: "video/mp4",
                      storage_business_state: "ACTIVE",
                      restore_state: "READY",
                      legal_hold: false,
                      commercial_hold: false,
                      archived_at: null,
                      created_by: publication.owner_user_id,
                      uploader_internal: false,
                    };
                    if (!isSuitableStreamingAsset(probeRow, publication.runtime_minutes)) continue;
                    // One copy per quality band, and never a heavy
                    // duplicate while seeking a smaller rendition
                    // (e.g. the bridge-private 1080p twin).
                    const probeMbps = streamingAssetMbps(probeRow, publication.runtime_minutes);
                    if (
                      !shouldRegisterProbedStreamingAsset({
                        probeMbps,
                        requestedQuality,
                        representedQualities,
                        hasPicked: Boolean(picked),
                        pickedMbps,
                      })
                    ) {
                      continue;
                    }
                    const inserted = await sql<{ id: string }>`
                      insert into bridge_assets (id, title_id, kind, s3_key, content_type, byte_size, created_by)
                      select ${probeRow.id}, ${input.bridgeTitleId}, 'streaming_copy', ${probeKey}, 'video/mp4', ${live.byteSize}, ${publication.owner_user_id}
                      where not exists (
                        select 1 from bridge_assets
                        where title_id = ${input.bridgeTitleId} and kind = 'streaming_copy' and s3_key = ${probeKey}
                      )
                      returning id
                    `;
                    if (inserted[0]?.id) {
                      await sql`
                        insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
                        values (${publication.owner_user_id}, 'asset.streaming_copy_registered', 'bridge_asset', ${probeRow.id},
                          ${JSON.stringify({ titleId: input.bridgeTitleId, kind: "streaming_copy", byteSize: live.byteSize, via: "loop_playback_rendition_probe" })}::jsonb)
                      `;
                      registeredRows.push(probeRow);
                      representedQualities.push(
                        streamingAssetQuality(probeRow, publication.runtime_minutes),
                      );
                    } else {
                      const existing = await sql<AssetRow>`
                        select id, kind, s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                               checksum_sha256, byte_size, content_type, storage_business_state, restore_state, legal_hold, commercial_hold, created_by,
                               (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
                        from bridge_assets
                        where title_id = ${input.bridgeTitleId} and kind = 'streaming_copy' and s3_key = ${probeKey}
                        limit 1
                      `;
                      if (
                        existing[0] &&
                        isSuitableStreamingAsset(existing[0], publication.runtime_minutes)
                      ) {
                        registeredRows.push(existing[0]);
                        representedQualities.push(
                          streamingAssetQuality(existing[0], publication.runtime_minutes),
                        );
                      }
                    }
                    // No break: keep probing so every suitable smaller
                    // rendition (720p and 480p) registers in one pass.
                  } catch (probeError) {
                    console.error("[bridge] streaming rendition probe failed", {
                      errorType:
                        probeError instanceof Error ? probeError.name : "unknown",
                      status: probeErrorStatus(probeError),
                      object: probeKey.split("/").pop() ?? null,
                      listed: listedByteSize !== null,
                    });
                  }
                }
              }
              // Re-pick over trusted + newly registered rows so the
              // requested quality (or the smooth auto fallback) is
              // what actually serves after registration.
              const finalPicked = pickStreamingAsset(
                [...trusted, ...registeredRows],
                publication.runtime_minutes,
                requestedQuality,
              );
              console.info("[bridge] streaming rendition probe outcome", {
                registered: registeredRows.length > 0,
                registeredCount: registeredRows.length,
                registeredQualities: registeredRows.map((row) =>
                  streamingAssetQuality(row, publication.runtime_minutes),
                ),
                candidateRows: candidates.length,
                trustedRows: trusted.length,
                requestedQuality,
                quality: streamingAssetQuality(
                  finalPicked,
                  publication.runtime_minutes,
                ),
                byteSize: finalPicked ? Number(finalPicked.byte_size) || null : null,
                listedCount: probeListedCount,
                listingComplete: probeListingComplete,
              });
              if (finalPicked) {
                console.info("[bridge] streaming rendition picked", {
                  candidateRows: candidates.length,
                  requestedQuality,
                  quality: streamingAssetQuality(
                    finalPicked,
                    publication.runtime_minutes,
                  ),
                  byteSize: Number(finalPicked.byte_size) || null,
                });
                assetRows = [finalPicked];
                streamingPreferred = true;
              } else if (publication.master_key) {
                assetRows = await sql<AssetRow>`
              select id, s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, byte_size, content_type, storage_business_state, restore_state, legal_hold, commercial_hold,
                     (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
              from bridge_assets
              where title_id = ${input.bridgeTitleId} and kind = 'master'
                and (s3_key = ${publication.master_key} or verified_object_key = ${publication.master_key}
                  or s3_key || '.verified/' || id::text = ${publication.master_key})
              order by (to_jsonb(bridge_assets)->>'archived_at') is not null, created_at desc limit 20
            `;
              } else {
                return Response.json({ error: "Requested asset is not available" }, { status: 404 });
              }
            } else if (picked) {
              console.info("[bridge] streaming rendition picked", {
                candidateRows: candidates.length,
                requestedQuality,
                quality: pickedQuality,
                byteSize: Number(picked.byte_size) || null,
              });
              assetRows = [picked];
              streamingPreferred = true;
            } else if (publication.master_key) {
              assetRows = await sql<AssetRow>`
              select id, s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, byte_size, content_type, storage_business_state, restore_state, legal_hold, commercial_hold,
                     (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
              from bridge_assets
              where title_id = ${input.bridgeTitleId} and kind = 'master'
                and (s3_key = ${publication.master_key} or verified_object_key = ${publication.master_key}
                  or s3_key || '.verified/' || id::text = ${publication.master_key})
              order by (to_jsonb(bridge_assets)->>'archived_at') is not null, created_at desc limit 20
            `;
            } else {
              return Response.json({ error: "Requested asset is not available" }, { status: 404 });
            }
          } else if (input.role === "POSTER" && publication.poster_key) {
            assetRows = await sql<AssetRow>`
              select id, s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, byte_size, content_type, storage_business_state, restore_state,
                     legal_hold, commercial_hold,
                     (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
              from bridge_assets
              where title_id = ${input.bridgeTitleId}
                and kind in ('poster', 'poster_vertical')
                and (s3_key = ${publication.poster_key} or verified_object_key = ${publication.poster_key}
                  or s3_key || '.verified/' || id::text = ${publication.poster_key})
              order by (to_jsonb(bridge_assets)->>'archived_at') is not null, created_at desc limit 20
            `;
          } else if (input.role === "BACKDROP") {
            // Hero artwork is horizontal only (Abijith, 2026-12-20):
            // clean backdrop first, then the horizontal poster/thumbnail.
            // A vertical poster never fills the hero slot; cards keep it.
            assetRows = await sql<AssetRow>`
              select id, kind, s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, byte_size, content_type, storage_business_state, restore_state,
                     legal_hold, commercial_hold,
                     (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
              from bridge_assets
              where title_id = ${input.bridgeTitleId}
                and kind in ('backdrop_horizontal', 'poster_horizontal', 'thumbnail')
                and byte_size > 0
                and (not (to_jsonb(bridge_assets) ? 'archived_at') or to_jsonb(bridge_assets)->>'archived_at' is null)
              order by case kind when 'backdrop_horizontal' then 0 when 'poster_horizontal' then 1 else 2 end,
                       created_at desc limit 20
            `;
          } else if (input.role === "TRAILER") {
            // Trailer uploads are stored as screener assets; only a
            // trailer-named, trailer-sized screener (or trailer-kind asset)
            // is the public trailer. A private buyer screener never serves.
            assetRows = (await sql<AssetRow>`
              select id, kind, s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, byte_size, content_type, storage_business_state, restore_state,
                     legal_hold, commercial_hold,
                     (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
              from bridge_assets
              where title_id = ${input.bridgeTitleId}
                and kind in ('trailer', 'screener')
                and byte_size > 0
                and (not (to_jsonb(bridge_assets) ? 'archived_at') or to_jsonb(bridge_assets)->>'archived_at' is null)
              order by (kind = 'trailer') desc, created_at desc limit 20
            `).filter((row) => isPublicTrailerAsset(row));
          } else {
            return Response.json({ error: "Requested asset is not available" }, { status: 404 });
          }

          const pointer =
            input.role === "MASTER" && !streamingPreferred
              ? publication.master_key
              : input.role === "POSTER"
                ? publication.poster_key
                : null;
          // Same selection as publish: first publishable row backing the
          // pointer, so an unusable newer duplicate cannot shadow playback.
          let asset =
            assetRows.find((row) => !row.archived_at && isPublishableAsset(row)) ??
            assetRows.find((row) => isReferencedArchivedAsset(row, pointer)) ??
            assetRows[0];
          const bucket = bridgeEnv.ociBucket();
          // A streaming copy that cannot be served (wrong recorded
          // bucket, bad checksum) must not dead-end playback: fall
          // back to the verified master.
          if (
            streamingPreferred &&
            publication.master_key &&
            (!asset ||
              (asset.storage_bucket && bucket && asset.storage_bucket !== bucket) ||
              (asset.checksum_sha256 && !/^[a-f0-9]{64}$/i.test(asset.checksum_sha256)))
          ) {
            const masterRows = await sql<AssetRow>`
              select id, s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, byte_size, content_type, storage_business_state, restore_state, legal_hold, commercial_hold,
                     (to_jsonb(bridge_assets)->>'archived_at')::timestamptz as archived_at
              from bridge_assets
              where title_id = ${input.bridgeTitleId} and kind = 'master'
                and (s3_key = ${publication.master_key} or verified_object_key = ${publication.master_key}
                  or s3_key || '.verified/' || id::text = ${publication.master_key})
              order by (to_jsonb(bridge_assets)->>'archived_at') is not null, created_at desc limit 20
            `;
            const master =
              masterRows.find((row) => !row.archived_at && isPublishableAsset(row)) ??
              masterRows.find((row) => isReferencedArchivedAsset(row, publication.master_key)) ??
              masterRows[0];
            if (master) {
              asset = master;
              streamingPreferred = false;
            }
          }
          // DIT-mirrored, sealed-upload and legacy verified assets are all
          // served from the exact recorded object; the upstream OCI fetch
          // below proves the object currently exists. A recorded DIT bucket
          // that differs from the configured bucket still fails closed.
          const effectivePointer = streamingPreferred ? null : pointer ?? (input.role === "MASTER" ? publication.master_key : null);
          const objectKey = effectivePointer ? publishObjectKey(asset, effectivePointer) : assetObjectKey(asset);
          if (
            !asset || !bucket || !objectKey ||
            (!isPublishableAsset(asset) && !isReferencedArchivedAsset(asset, effectivePointer)) ||
            (asset.storage_bucket && asset.storage_bucket !== bucket) ||
            (asset.checksum_sha256 && !/^[a-f0-9]{64}$/i.test(asset.checksum_sha256))
          ) return deny(404, "Verified OCI asset is unavailable", streamingPreferred ? "streaming_asset_unavailable" : "asset_unavailable");

          // Poster derivative: Loop cards must not download a multi-MB
          // print original (Jananam's verified vertical poster is
          // ~18.6 MB, so it looked blank on mobile). Derive a small JPEG
          // at serve time from this exact gate-checked poster asset —
          // same artwork, aspect preserved, vertical stays vertical, no
          // stored derivative and no production data written. Range is
          // ignored for the derivative (a 200 full-body reply is valid);
          // master/trailer streaming below is unchanged. Any resize
          // failure falls back to the original verified bytes.
          if (
            shouldDerivePoster({
              role: input.role,
              byteSize: asset.byte_size,
              contentType: asset.content_type,
            })
          ) {
            const derivativeWidth =
              input.role === "BACKDROP"
                ? BACKDROP_DERIVATIVE_WIDTH
                : POSTER_DERIVATIVE_WIDTH;
            const derivativeHeaders = (byteLength: number, source: string) =>
              new Headers({
                "Content-Type": "image/jpeg",
                "Content-Length": String(byteLength),
                "Cache-Control": "private, no-store",
                "Vary": "Authorization",
                "Cross-Origin-Resource-Policy": "same-site",
                "X-Content-Type-Options": "nosniff",
                "X-Poster-Derivative": `${source};w=${derivativeWidth}`,
              });
            const cacheKey = posterDerivativeCacheKey(asset, derivativeWidth);
            const cached = posterDerivativeCache.get(cacheKey);
            if (cached) {
              return new Response(cached as BodyInit, {
                status: 200,
                headers: derivativeHeaders(cached.byteLength, "cache"),
              });
            }
            try {
              const full = await fetchObjectResponse(objectKey, bucket);
              if (!full.ok || !full.body) {
                await full.body?.cancel();
                return new Response(null, { status: 502 });
              }
              const fullType = (full.headers.get("content-type") || "")
                .split(";")[0]
                .trim()
                .toLowerCase();
              const recordedType = (asset.content_type || "")
                .split(";")[0]
                .trim()
                .toLowerCase();
              if (
                !fullType ||
                (recordedType && fullType !== recordedType) ||
                !fullType.startsWith("image/")
              ) {
                await full.body.cancel();
                return new Response(null, { status: 502 });
              }
              if (!isDerivablePosterType(fullType)) {
                // Valid image outside the derivative allowlist (legacy
                // poster, e.g. GIF/BMP): serve the verified original
                // bytes instead of failing the poster.
                const headers = new Headers({
                  "Content-Type": fullType,
                  "Cache-Control": "private, no-store",
                  "Vary": "Authorization",
                  "Accept-Ranges": "bytes",
                  "Cross-Origin-Resource-Policy": "same-site",
                  "X-Content-Type-Options": "nosniff",
                  "X-Poster-Derivative": "fallback-original",
                });
                const length = full.headers.get("content-length");
                if (length) headers.set("Content-Length", length);
                return new Response(full.body, { status: 200, headers });
              }
              const declaredLength = Number(
                full.headers.get("content-length") || "",
              );
              if (
                Number.isFinite(declaredLength) &&
                declaredLength > POSTER_DERIVATIVE_MAX_INPUT_BYTES
              ) {
                // Too large to buffer safely; stream the original below.
                await full.body.cancel();
              } else {
                const original = new Uint8Array(await full.arrayBuffer());
                if (original.byteLength <= POSTER_DERIVATIVE_MAX_INPUT_BYTES) {
                  try {
                    const derived = await derivePosterJpeg(original, derivativeWidth);
                    if (derived.byteLength < original.byteLength) {
                      posterDerivativeCache.set(cacheKey, derived);
                      return new Response(derived as BodyInit, {
                        status: 200,
                        headers: derivativeHeaders(
                          derived.byteLength,
                          "derived",
                        ),
                      });
                    }
                  } catch (deriveError) {
                    console.error("[bridge] poster derivative failed", {
                      errorType:
                        deriveError instanceof Error
                          ? deriveError.name
                          : "unknown",
                    });
                  }
                  // Resize failed or did not shrink: serve the verified
                  // original bytes already in hand rather than refetching.
                  return new Response(original as BodyInit, {
                    status: 200,
                    headers: new Headers({
                      "Content-Type": fullType,
                      "Content-Length": String(original.byteLength),
                      "Cache-Control": "private, no-store",
                      "Vary": "Authorization",
                      "Accept-Ranges": "bytes",
                      "Cross-Origin-Resource-Policy": "same-site",
                      "X-Content-Type-Options": "nosniff",
                      "X-Poster-Derivative": "fallback-original",
                    }),
                  });
                }
              }
            } catch (derivativeError) {
              // Fall through to the original streaming path below.
              console.error("[bridge] poster derivative unavailable", {
                errorType:
                  derivativeError instanceof Error
                    ? derivativeError.name
                    : "unknown",
              });
            }
          }

          if (input.role === "MASTER" || input.role === "TRAILER") {
            console.info("[bridge] loop media delivery", {
              role: input.role,
              kind: asset.kind ?? null,
              requestedQuality:
                input.role === "MASTER" ? (input.quality ?? "auto") : null,
              quality:
                input.role === "MASTER" && streamingPreferred
                  ? streamingAssetQuality(asset, publication.runtime_minutes)
                  : null,
              byteSize: Number(asset.byte_size) || null,
              streamingPreferred,
              hasRange: Boolean(range),
              parRequested: wantsParRedirect(
                input.role,
                request.headers.get("x-bridge-delivery"),
              ),
              hasEntitlementExpiry: entitlementExpiresAtMs !== null,
            });
          }
          // Direct OCI delivery for master/trailer: proxying every byte
          // through the Loop and Bridge Vercel functions capped playback
          // at ~7 Mbps with 5-7s first-byte (measured live 2026-12-20),
          // far below the master's ~50 Mbps. All gates above have
          // already passed; mint a short-lived PAR for this exact
          // verified object and let the browser range directly from OCI.
          // If PAR minting fails, fall through to the streaming path
          // below: slow playback beats no playback.
          if (
            wantsParRedirect(
              input.role,
              request.headers.get("x-bridge-delivery"),
            )
          ) {
            try {
              // Cap the PAR by rental + publication expiry: a direct URL
              // must not keep authorizing reads after either ends. When
              // Loop sent no rental expiry, cap by the signed token's own
              // 5-minute expiry instead of silently proxy-streaming every
              // byte through two Vercel functions (~7 Mbps chain vs the
              // 7.8 Mbps Jananam rendition = buffering, 2026-12-27). The
              // token was minted only after Loop verified the rental, so
              // a PAR no longer-lived than that token cannot outlive the
              // authorization that produced it.
              const tokenCapMs =
                input.role === "MASTER" &&
                entitlementExpiresAtMs === null &&
                typeof input.exp === "number" &&
                input.exp * 1000 > Date.now()
                  ? Math.min(input.exp * 1000, Date.now() + 300_000)
                  : null;
              if (
                input.role === "MASTER" &&
                entitlementExpiresAtMs === null &&
                tokenCapMs === null
              ) {
                // No verified expiry to cap a direct URL: proxy-stream
                // instead of starting a fresh PAR window (Codex P2).
                throw new Error("No verified expiry for direct delivery");
              }
              const expiresInSeconds = parTtlSeconds(input.role, [
                entitlementExpiresAtMs ?? tokenCapMs,
                publication.window_end
                  ? new Date(String(publication.window_end)).getTime()
                  : null,
              ]);
              if (expiresInSeconds === 0) {
                throw new Error("Authorization expiry too near for direct delivery");
              }
              // HEAD-verify first, then mint: a PAR is never created for
              // an object that does not match the verified record.
              const live = await verifyObject(objectKey, undefined, bucket);
              if (
                !parObjectMatchesAsset({
                  role: input.role,
                  recordedByteSize: asset.byte_size,
                  recordedContentType: asset.content_type,
                  liveByteSize: live.byteSize,
                  liveContentType: live.contentType,
                })
              ) {
                // Size mismatch = changed/truncated object: fail
                // closed, never stream it for a paid rental.
                const recordedSize = Number(asset.byte_size);
                if (
                  Number.isFinite(recordedSize) &&
                  recordedSize > 0 &&
                  live.byteSize !== recordedSize
                ) {
                  return new Response(null, { status: 502 });
                }
                // Genuine type mismatch: fall through to streaming
                // below, which serves the role-proven type (slow
                // beats MediaError 4).
                throw new Error("PAR object type does not match verified asset record");
              }
              const signed = await signDownload({
                key: objectKey,
                bucket,
                expiresIn: expiresInSeconds,
              });
              // Stored OCI type is generic (rendition uploaded
              // outside Bridge) but the verified record proves the
              // video type and exact size matched above: carry the
              // GetObject httpResponseContentType override so the
              // browser ranges directly from OCI as video/mp4.
              // Proxy streaming buffered (~7 Mbps chain vs 7.8 Mbps
              // rendition, founder 2026-12-27). Probe the minted
              // PAR first; if OCI does not honour the override,
              // fall through to proxy streaming instead of handing
              // the browser application/octet-stream (MediaError 4).
              const contentTypeOverride = parResponseContentTypeOverride({
                recordedContentType: asset.content_type,
                liveContentType: live.contentType,
              });
              const deliveryUrl = withParContentTypeOverride(
                signed.url,
                contentTypeOverride,
              );
              if (contentTypeOverride) {
                // OCI documents response-header overrides for PAR
                // GET requests; HeadObject has no such parameter, so
                // probe with a one-byte GET range, not HEAD.
                const probe = await fetch(deliveryUrl, {
                  method: "GET",
                  headers: { range: "bytes=0-0" },
                  redirect: "error",
                  signal: AbortSignal.timeout(15_000),
                });
                const probeType = (probe.headers.get("content-type") || "")
                  .split(";")[0]
                  .trim()
                  .toLowerCase();
                const probeRangeTotal = Number(
                  (probe.headers.get("content-range") || "").split("/")[1] ||
                    "",
                );
                const overrideHonoured =
                  probe.status === 206 &&
                  probeType === contentTypeOverride &&
                  probeRangeTotal === live.byteSize;
                await probe.body?.cancel();
                console.info("[bridge] PAR content-type override probe", {
                  role: input.role,
                  kind: asset.kind ?? null,
                  byteSize: live.byteSize,
                  overrideHonoured,
                });
                if (!overrideHonoured) {
                  throw new Error(
                    "PAR content-type override not honoured by OCI",
                  );
                }
              }
              console.info("[bridge] loop media delivery mode", {
                mode: "par-redirect",
                role: input.role,
                kind: asset.kind ?? null,
                byteSize: live.byteSize,
                contentTypeOverride: Boolean(contentTypeOverride),
              });
              return Response.json(
                {
                  delivery: "redirect",
                  url: deliveryUrl,
                  expiresInSeconds,
                },
                { headers: { "Cache-Control": "private, no-store" } },
              );
            } catch (parError) {
              console.error("[bridge] PAR delivery unavailable, streaming", {
                errorType:
                  parError instanceof Error ? parError.name : "unknown",
                role: input.role,
              });
            }
          }

          const upstream = await fetchObjectResponse(objectKey, bucket, range || undefined);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: upstream.status === 416 ? 416 : 502 });
          }
          const upstreamType = (upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
          const expectedType = (asset.content_type || "").split(";")[0].trim().toLowerCase();
          // Legacy assets may have no recorded content_type; accept the
          // upstream type when it fits the role instead of 502-ing the
          // poster/trailer. A recorded type that disagrees still fails.
          const roleTypeOk = input.role === "POSTER" || input.role === "BACKDROP"
            ? upstreamType.startsWith("image/")
            : upstreamType.startsWith("video/");
          const expectedRoleOk = input.role === "POSTER" || input.role === "BACKDROP"
            ? expectedType.startsWith("image/")
            : expectedType.startsWith("video/");
          // OCI uploads often land as application/octet-stream while
          // the asset record carries the real video type (or the
          // reverse). Either side proving the role type is enough;
          // serve that type so nosniff does not kill playback.
          // A genuine role mismatch (image for master) still fails.
          if (!roleTypeOk && !expectedRoleOk) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }
          const servedType = roleTypeOk ? upstreamType : expectedType;
          const headers = new Headers({
            "Content-Type": servedType,
            "Cache-Control": "private, no-store",
            "Vary": "Authorization",
            "Accept-Ranges": "bytes",
            "Cross-Origin-Resource-Policy": "same-site",
            "X-Content-Type-Options": "nosniff",
          });
          for (const name of ["content-length", "content-range"]) {
            const value = upstream.headers.get(name);
            if (value) headers.set(name, value);
          }
          return new Response(upstream.body, { status: upstream.status, headers });
        } catch (error) {
          console.error("[bridge] Loop media proxy denied or failed", {
            errorType: error instanceof Error ? error.name : "unknown",
            errorCode: (error as { code?: string })?.code ?? null,
            role: input.role,
          });
          return Response.json({ error: "Bridge media delivery unavailable" }, { status: 502 });
        }
      },
    },
  },
});
