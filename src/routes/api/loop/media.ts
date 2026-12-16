import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { parseSingleByteRange, verifyLoopMediaSignature } from "@/lib/bridge/loop-media-auth";
import { findCoveringRightsGrant } from "@/lib/bridge/rights-coverage";
import { fetchObjectResponse, verifyObject } from "@/lib/bridge/oci-object-storage.server";
import { hasVerifiedOciReadback, isLoopMediaRoleAuthorized, type LoopMediaRole } from "@/lib/bridge/loop-media-authorization";
import { bridgeEnv } from "@/lib/bridge/env";
import { rewriteBridgeHlsPlaylist } from "@/lib/bridge/hls-package";

type MediaRole = LoopMediaRole;

type MediaRequest = {
  loopTitleId: string;
  bridgeTitleId: string;
  role: MediaRole;
  userId: string | null;
  territory: string;
  resourceId?: string;
};

function covers(values: unknown, expected: string, wildcards: string[] = []) {
  if (!Array.isArray(values)) return false;
  const set = new Set(values.filter((v): v is string => typeof v === "string").map((v) => v.trim().toUpperCase()));
  return set.has(expected.toUpperCase()) || wildcards.some((v) => set.has(v));
}

function safeRole(value: unknown): value is MediaRole {
  return value === "MASTER" || value === "POSTER" || value === "TRAILER" || value === "HLS";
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
          ((input.role === "MASTER" || input.role === "HLS") && (typeof input.userId !== "string" || !input.userId)) ||
          (input.role === "HLS" && (typeof input.resourceId !== "string" || !/^(master|[A-Za-z0-9_-]{1,128})$/.test(input.resourceId))) ||
          (input.role !== "HLS" && input.resourceId !== undefined)
        ) {
          return Response.json({ error: "Invalid media request" }, { status: 400 });
        }

        const range = parseSingleByteRange(request.headers.get("range"));
        if (range === undefined) return Response.json({ error: "Invalid byte range" }, { status: 416 });

        try {
          const sql = await getSql();
          const publications = await sql<{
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
            rights_grant_id: string | null;
            title_license_id: string | null;
          }>`
            select p.authorization_status, p.window_start, p.window_end, p.territories,
                   p.languages, p.exploitation_models, p.revoked_at, p.approved_at,
                   p.rights_grant_id, p.title_license_id,
                   t.status as title_status, t.language, t.master_key, t.poster_key
            from bridge_loop_publications p
            join bridge_titles t on t.id = p.bridge_title_id
            where p.bridge_title_id = ${input.bridgeTitleId}
              and p.loop_title_id = ${input.loopTitleId}
              and t.merged_into_title_id is null
            limit 1
          `;
          const publication = publications[0];
          const now = Date.now();
          if (!isLoopMediaRoleAuthorized(publication ?? null, input.role, now)) {
            return Response.json({ error: "Bridge publication is not active or has been revoked" }, { status: 403 });
          }

          if (
            !covers(publication.territories, input.territory, ["WORLDWIDE", "GLOBAL", "ALL", "*"]) ||
            !covers(publication.languages, publication.language, ["ALL", "*"]) ||
            !covers(publication.exploitation_models, "TVOD")
          ) return Response.json({ error: "Publication does not authorize this territory or access model" }, { status: 403 });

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
          const publicationWindowStart = publication.window_start;
          if (!publicationWindowStart) {
            return Response.json({ error: "Bridge publication window is not active" }, { status: 403 });
          }
          const grant = findCoveringRightsGrant(grants, {
            destination: "CRAYONS_LOOP",
            territories: [input.territory],
            languages: [publication.language],
            exploitationModels: ["TVOD"],
            windowStart: new Date(publicationWindowStart).toISOString(),
            windowEnd: publication.window_end ? new Date(publication.window_end).toISOString() : null,
          });
          if (!grant) return Response.json({ error: "Current Bridge rights grant does not cover playback" }, { status: 403 });

          const license = await sql<{ ok: boolean }>`
            select exists (
              select 1 from bridge_title_licenses l
              join bridge_title_license_destinations d on d.license_id = l.id
              join bridge_profiles approver on approver.user_id = l.approved_by::text
              where l.id = ${publication.title_license_id}
                and l.title_id = ${input.bridgeTitleId}
                and l.rights_grant_id = ${grant.id}
                and l.status in ('APPROVED','AUTHORIZED')
                and l.owner_accepted_at is not null
                and l.approved_at is not null and l.approved_by is not null
                and approver.internal_role = 'super_admin' and approver.email_verified is true
                and l.agreement_document_id is not null
                and l.approved_rights_model is not null
                and l.approved_term_type is not null
                and l.approved_third_party_distribution_policy is not null
                and d.title_id = l.title_id and d.destination = 'CRAYONS_LOOP'
                and d.status = 'AUTHORIZED' and d.authorized_at is not null and d.revoked_at is null
            ) as ok
          `;
          const packageRows = await sql<{ ok: boolean }>`
            select exists (
              select 1 from bridge_destination_packages p
              where p.title_id = ${input.bridgeTitleId}
                and p.destination = 'CRAYONS_LOOP'
                and p.rights_grant_id = ${grant.id}
                and p.readiness_state in ('AUTHORIZED','DELIVERED')
                and p.authorized_by is not null and p.authorized_at is not null
            ) as ok
          `;
          const qc = await sql<{ ok: boolean }>`
            select exists (
              select 1 from bridge_qc_cases q
              join bridge_destination_packages p on p.qc_case_id = q.id
              where p.title_id = ${input.bridgeTitleId}
                and p.destination = 'CRAYONS_LOOP'
                and p.rights_grant_id = ${grant.id}
                and q.title_id = ${input.bridgeTitleId} and q.status = 'PASSED'
            ) as ok
          `;
          const legal = await sql<{ ok: boolean }>`
            select exists (
              select 1 from bridge_legal_cases l
              join bridge_destination_packages p on p.legal_case_id = l.id
              where p.title_id = ${input.bridgeTitleId}
                and p.destination = 'CRAYONS_LOOP'
                and p.rights_grant_id = ${grant.id}
                and l.title_id = ${input.bridgeTitleId} and l.status = 'APPROVED'
            ) as ok
          `;
          const evidence = await sql<{ agreement_ok: boolean; ownership_ok: boolean }>`
            select
              exists (
                select 1 from bridge_legal_evidence_reviews r
                join bridge_profiles reviewer on reviewer.user_id = r.reviewer_user_id
                join bridge_title_licenses l on l.id = ${publication.title_license_id}
                where r.title_id = ${input.bridgeTitleId}
                  and r.source_kind = 'creator_document'
                  and r.document_id = l.agreement_document_id
                  and r.decision = 'ACCEPTED_AS_EVIDENCE'
                  and reviewer.internal_role = 'legal_reviewer' and reviewer.email_verified is true
                  and r.reviewer_user_id <> l.approved_by::text
              ) as agreement_ok,
              exists (
                select 1 from bridge_title_document_links dl
                join bridge_legal_evidence_reviews r
                  on r.title_id = dl.title_id and r.document_id = dl.document_id
                join bridge_profiles reviewer on reviewer.user_id = r.reviewer_user_id
                join bridge_title_licenses l on l.id = ${publication.title_license_id}
                where dl.title_id = ${input.bridgeTitleId}
                  and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
                  and r.source_kind = 'creator_document'
                  and r.decision = 'ACCEPTED_AS_EVIDENCE'
                  and reviewer.internal_role = 'legal_reviewer' and reviewer.email_verified is true
                  and r.reviewer_user_id <> l.approved_by::text
              ) as ownership_ok
          `;
          const gates = await sql<{
            ott_preparation_status: string;
            packaging_status: string;
            curation_status: string;
            delivery_status: string;
          }>`
            select ott_preparation_status, packaging_status, curation_status, delivery_status
            from bridge_title_gate_certifications
            where title_id = ${input.bridgeTitleId}
            limit 1
          `;
          if (
            !license[0]?.ok || !packageRows[0]?.ok || !qc[0]?.ok || !legal[0]?.ok ||
            !evidence[0]?.agreement_ok || !evidence[0]?.ownership_ok ||
            gates[0]?.ott_preparation_status !== "READY" ||
            gates[0]?.packaging_status !== "COMPLETE" ||
            gates[0]?.curation_status !== "APPROVED" ||
            gates[0]?.delivery_status !== "READY"
          ) return Response.json({ error: "Bridge QC, Legal or release certification is incomplete" }, { status: 403 });

          if (input.role === "MASTER" || input.role === "HLS") {
            const identities = await sql<{ bridge_user_id: string }>`
              select bridge_user_id from bridge_loop_identity_links
              where auth_user_id = ${input.userId}::uuid and verified_at is not null
              limit 1
            `;
            if (!identities[0]?.bridge_user_id) return Response.json({ error: "Verified Loop identity link required" }, { status: 403 });

            const entitlements = await sql<{ id: string }>`
              select id from loop_user_tvod_entitlements
              where user_id = ${input.userId}::uuid
                and title_id = ${input.loopTitleId}
                and access_type = 'RENTAL'
                and status = 'ACTIVE'
                and expires_at > now()
              limit 1
            `;
            if (!entitlements[0]) return Response.json({ error: "Active rental entitlement required" }, { status: 403 });
          }

          if (input.role === "HLS") {
            type HlsResourceRow = {
              session_id: string; resource_id: string; resource_kind: "MANIFEST" | "SEGMENT";
              relative_path: string; content_type: string; verified_object_key: string; storage_bucket: string;
              storage_verified_at: string | Date; checksum_sha256: string; byte_size: number | string;
              storage_object_status: string; storage_copy_type: string; storage_object_verified_at: string | Date;
              storage_object_etag: string; storage_object_sha256: string; storage_object_byte_size: number | string;
              manifest_sha256: string; manifest_byte_size: number | string; manifest_title_id: string;
              primary_manifest_verified: boolean; recovery_bucket: string; recovery_object_key: string;
              recovery_object_status: string; recovery_copy_type: string; recovery_object_verified_at: string | Date;
              recovery_object_etag: string; recovery_object_sha256: string; recovery_object_byte_size: number | string;
              recovery_manifest_verified: boolean;
            };
            const resources = await sql<HlsResourceRow[]>`
              select r.session_id, r.resource_id, r.resource_kind, r.relative_path, r.content_type,
                     o.object_key as verified_object_key, o.bucket_name as storage_bucket,
                     o.verified_at as storage_verified_at, f.sha256 as checksum_sha256, f.byte_size,
                     o.status as storage_object_status, o.copy_type as storage_copy_type,
                     o.verified_at as storage_object_verified_at, o.etag as storage_object_etag,
                     o.sha256 as storage_object_sha256, o.byte_size as storage_object_byte_size,
                     f.sha256 as manifest_sha256, f.byte_size as manifest_byte_size, s.title_id as manifest_title_id,
                     exists (select 1 from bridge_dit_copy_verifications cv
                       join bridge_dit_ingest_sessions cs on cs.id = cv.session_id
                       where cv.session_id = o.session_id and cv.copy_type = 'PRIMARY' and cv.verified is true
                         and cv.manifest_sha256 = cs.source_manifest_sha256
                         and cv.file_count = cs.source_file_count and cv.total_bytes = cs.source_total_bytes
                     ) as primary_manifest_verified,
                     ro.bucket_name as recovery_bucket, ro.object_key as recovery_object_key,
                     ro.status as recovery_object_status, ro.copy_type as recovery_copy_type,
                     ro.verified_at as recovery_object_verified_at, ro.etag as recovery_object_etag,
                     ro.sha256 as recovery_object_sha256, ro.byte_size as recovery_object_byte_size,
                     exists (select 1 from bridge_dit_copy_verifications cv
                       join bridge_dit_ingest_sessions cs on cs.id = cv.session_id
                       where cv.session_id = o.session_id and cv.copy_type = 'RECOVERY' and cv.verified is true
                         and cv.manifest_sha256 = cs.source_manifest_sha256
                         and cv.file_count = cs.source_file_count and cv.total_bytes = cs.source_total_bytes
                     ) as recovery_manifest_verified
              from bridge_hls_package_resources r
              join bridge_dit_ingest_sessions s on s.id = r.session_id and s.title_id = r.title_id
              join bridge_dit_ingest_files f on f.session_id = r.session_id and f.relative_path = r.relative_path
              join bridge_dit_storage_objects o on o.session_id = r.session_id and o.relative_path = r.relative_path and o.copy_type = 'PRIMARY'
              join bridge_dit_storage_objects ro on ro.session_id = r.session_id and ro.relative_path = r.relative_path and ro.copy_type = 'RECOVERY'
              where r.title_id = ${input.bridgeTitleId} and r.resource_id = ${input.resourceId}
                and r.status = 'READY' and s.status = 'SIGNED_OFF'
                and o.status = 'VERIFIED' and o.verified_at is not null and o.etag is not null
                and lower(o.sha256) = lower(f.sha256) and o.byte_size = f.byte_size
                and ro.status = 'VERIFIED' and ro.verified_at is not null and ro.etag is not null
                and lower(ro.sha256) = lower(f.sha256) and ro.byte_size = f.byte_size
              order by s.signed_off_at desc limit 1
            `;
            const resource = resources[0];
            const bucket = bridgeEnv.ociBucket();
            const evidence = resource ? {
              storage_provider: "OCI", storage_bucket: resource.storage_bucket, storage_verified_at: resource.storage_verified_at,
              checksum_sha256: resource.checksum_sha256, byte_size: resource.byte_size,
              storage_object_status: resource.storage_object_status, storage_copy_type: resource.storage_copy_type,
              storage_object_verified_at: resource.storage_object_verified_at, storage_object_etag: resource.storage_object_etag,
              storage_object_sha256: resource.storage_object_sha256, storage_object_byte_size: resource.storage_object_byte_size,
              manifest_sha256: resource.manifest_sha256, manifest_byte_size: resource.manifest_byte_size,
              manifest_title_id: resource.manifest_title_id, primary_manifest_verified: resource.primary_manifest_verified,
              recovery_bucket: resource.recovery_bucket, recovery_object_key: resource.recovery_object_key,
              recovery_object_status: resource.recovery_object_status, recovery_copy_type: resource.recovery_copy_type,
              recovery_object_verified_at: resource.recovery_object_verified_at, recovery_object_etag: resource.recovery_object_etag,
              recovery_object_sha256: resource.recovery_object_sha256, recovery_object_byte_size: resource.recovery_object_byte_size,
              recovery_manifest_verified: resource.recovery_manifest_verified,
            } : null;
            if (!resource || !bucket || resource.storage_bucket !== bucket || !resource.verified_object_key ||
                !resource.recovery_object_key || !evidence || !hasVerifiedOciReadback(evidence, input.bridgeTitleId)) {
              return Response.json({ error: "Verified HLS package resource is unavailable" }, { status: 404 });
            }
            if (resource.resource_kind === "MANIFEST" && range !== null) {
              return Response.json({ error: "Byte ranges are not accepted for HLS playlists" }, { status: 416 });
            }
            const livePrimary = await verifyObject(resource.verified_object_key, resource.content_type, resource.storage_bucket);
            const liveRecovery = await verifyObject(resource.recovery_object_key, resource.content_type, resource.recovery_bucket);
            if (livePrimary.byteSize !== Number(resource.byte_size) || livePrimary.etag !== resource.storage_object_etag || !livePrimary.etag ||
                liveRecovery.byteSize !== Number(resource.byte_size) || liveRecovery.etag !== resource.recovery_object_etag || !liveRecovery.etag) {
              return Response.json({ error: "HLS Primary or Recovery object no longer matches verified read-back evidence" }, { status: 404 });
            }
            const upstream = await fetchObjectResponse(resource.verified_object_key, resource.storage_bucket,
              resource.resource_kind === "SEGMENT" ? range || undefined : undefined);
            if (!upstream.ok || !upstream.body) { await upstream.body?.cancel(); return new Response(null, { status: upstream.status === 416 ? 416 : 502 }); }
            const upstreamType = (upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
            const expectedType = resource.content_type.split(";")[0].trim().toLowerCase();
            if (!expectedType || upstreamType !== expectedType) { await upstream.body.cancel(); return new Response(null, { status: 502 }); }
            if (resource.resource_kind === "MANIFEST") {
              const playlist = await upstream.text();
              const packageRows = await sql<Array<{ resource_id: string; relative_path: string; resource_kind: "MANIFEST" | "SEGMENT" }>>`
                select resource_id, relative_path, resource_kind from bridge_hls_package_resources
                where title_id = ${input.bridgeTitleId} and session_id = ${resource.session_id} and status = 'READY'
              `;
              const rewritten = rewriteBridgeHlsPlaylist(playlist, resource.relative_path,
                packageRows.filter((row) => row.resource_id !== "master").map((row) => ({
                  resourceId: row.resource_id, relativePath: row.relative_path, resourceKind: row.resource_kind,
                })));
              return new Response(rewritten.playlist, { status: 200, headers: {
                "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "private, no-store",
                "Vary": "Authorization", "Cross-Origin-Resource-Policy": "same-site", "X-Content-Type-Options": "nosniff",
              }});
            }
            const headers = new Headers({ "Content-Type": upstreamType, "Cache-Control": "private, no-store",
              "Vary": "Authorization", "Accept-Ranges": "bytes", "Cross-Origin-Resource-Policy": "same-site",
              "X-Content-Type-Options": "nosniff" });
            for (const name of ["content-length", "content-range"]) { const value = upstream.headers.get(name); if (value) headers.set(name, value); }
            return new Response(upstream.body, { status: upstream.status, headers });
          }
          type AssetRow = {
            s3_key: string;
            verified_object_key: string | null;
            storage_provider: string | null;
            storage_bucket: string | null;
            storage_verified_at: string | Date | null;
            checksum_sha256: string | null;
            sha256?: string | null;
            byte_size: number | string | null;
            content_type: string | null;
            storage_business_state: string;
            restore_state: string;
            legal_hold: boolean;
            commercial_hold: boolean;
            storage_object_status: string | null;
            storage_copy_type: string | null;
            storage_object_verified_at: string | Date | null;
            storage_object_etag: string | null;
            storage_object_sha256: string | null;
            storage_object_byte_size: number | string | null;
            manifest_sha256: string | null;
            manifest_byte_size: number | string | null;
            manifest_title_id: string | null;
            primary_manifest_verified: boolean;
            recovery_bucket: string | null;
            recovery_object_key: string | null;
            recovery_object_status: string | null;
            recovery_copy_type: string | null;
            recovery_object_verified_at: string | Date | null;
            recovery_object_etag: string | null;
            recovery_object_sha256: string | null;
            recovery_object_byte_size: number | string | null;
            recovery_manifest_verified: boolean;
          };
          let assetRows: AssetRow[];
          if (input.role === "MASTER" && publication.master_key) {
            assetRows = await sql<AssetRow>`
              select a.s3_key, a.verified_object_key, a.storage_provider, a.storage_bucket, a.storage_verified_at,
                     a.checksum_sha256, a.byte_size, a.content_type, a.storage_business_state, a.restore_state,
                     a.legal_hold, a.commercial_hold, o.status as storage_object_status, o.copy_type as storage_copy_type,
                     o.verified_at as storage_object_verified_at, o.etag as storage_object_etag,
                     o.sha256 as storage_object_sha256, o.byte_size as storage_object_byte_size,
                     f.sha256 as manifest_sha256, f.byte_size as manifest_byte_size, s.title_id as manifest_title_id,
                     exists (
                       select 1 from bridge_dit_copy_verifications cv
                       join bridge_dit_ingest_sessions cs on cs.id = cv.session_id
                       where cv.session_id = o.session_id and cv.copy_type = 'PRIMARY' and cv.verified is true
                         and cv.manifest_sha256 = cs.source_manifest_sha256
                         and cv.file_count = cs.source_file_count and cv.total_bytes = cs.source_total_bytes
                     ) as primary_manifest_verified,
                     ro.bucket_name as recovery_bucket, ro.object_key as recovery_object_key,
                     ro.status as recovery_object_status, ro.copy_type as recovery_copy_type,
                     ro.verified_at as recovery_object_verified_at, ro.etag as recovery_object_etag,
                     ro.sha256 as recovery_object_sha256, ro.byte_size as recovery_object_byte_size,
                     exists (
                       select 1 from bridge_dit_copy_verifications cv
                       join bridge_dit_ingest_sessions cs on cs.id = cv.session_id
                       where cv.session_id = o.session_id and cv.copy_type = 'RECOVERY' and cv.verified is true
                         and cv.manifest_sha256 = cs.source_manifest_sha256
                         and cv.file_count = cs.source_file_count and cv.total_bytes = cs.source_total_bytes
                     ) as recovery_manifest_verified
              from bridge_assets a
              join bridge_dit_storage_objects o on o.id = a.storage_object_id
              join bridge_dit_ingest_sessions s on s.id = o.session_id and s.title_id = a.title_id
              join bridge_dit_ingest_files f on f.session_id = o.session_id and f.relative_path = o.relative_path
              left join bridge_dit_storage_objects ro
                on ro.session_id = o.session_id and ro.relative_path = o.relative_path and ro.copy_type = 'RECOVERY'
              where a.title_id = ${input.bridgeTitleId} and a.kind = 'master'
                and o.copy_type = 'PRIMARY' and o.status = 'VERIFIED' and o.verified_at is not null and o.etag is not null
                and lower(o.sha256) = lower(f.sha256) and o.byte_size = f.byte_size
                and (a.s3_key = ${publication.master_key} or a.verified_object_key = ${publication.master_key})
              order by a.created_at desc limit 1
            `;
          } else if (input.role === "POSTER" && publication.poster_key) {
            assetRows = await sql<AssetRow>`
              select a.s3_key, a.verified_object_key, a.storage_provider, a.storage_bucket, a.storage_verified_at,
                     a.checksum_sha256, a.sha256, a.byte_size, a.content_type, a.storage_business_state, a.restore_state,
                     a.legal_hold, a.commercial_hold, o.status as storage_object_status, o.copy_type as storage_copy_type,
                     o.verified_at as storage_object_verified_at, o.etag as storage_object_etag,
                     o.sha256 as storage_object_sha256, o.byte_size as storage_object_byte_size,
                     f.sha256 as manifest_sha256, f.byte_size as manifest_byte_size, s.title_id as manifest_title_id,
                     exists (
                       select 1 from bridge_dit_copy_verifications cv
                       join bridge_dit_ingest_sessions cs on cs.id = cv.session_id
                       where cv.session_id = o.session_id and cv.copy_type = 'PRIMARY' and cv.verified is true
                         and cv.manifest_sha256 = cs.source_manifest_sha256
                         and cv.file_count = cs.source_file_count and cv.total_bytes = cs.source_total_bytes
                     ) as primary_manifest_verified,
                     ro.bucket_name as recovery_bucket, ro.object_key as recovery_object_key,
                     ro.status as recovery_object_status, ro.copy_type as recovery_copy_type,
                     ro.verified_at as recovery_object_verified_at, ro.etag as recovery_object_etag,
                     ro.sha256 as recovery_object_sha256, ro.byte_size as recovery_object_byte_size,
                     exists (
                       select 1 from bridge_dit_copy_verifications cv
                       join bridge_dit_ingest_sessions cs on cs.id = cv.session_id
                       where cv.session_id = o.session_id and cv.copy_type = 'RECOVERY' and cv.verified is true
                         and cv.manifest_sha256 = cs.source_manifest_sha256
                         and cv.file_count = cs.source_file_count and cv.total_bytes = cs.source_total_bytes
                     ) as recovery_manifest_verified
              from bridge_assets a
              join bridge_dit_storage_objects o on o.id = a.storage_object_id
              join bridge_dit_ingest_sessions s on s.id = o.session_id and s.title_id = a.title_id
              join bridge_dit_ingest_files f on f.session_id = o.session_id and f.relative_path = o.relative_path
              left join bridge_dit_storage_objects ro
                on ro.session_id = o.session_id and ro.relative_path = o.relative_path and ro.copy_type = 'RECOVERY'
              where a.title_id = ${input.bridgeTitleId}
                and o.copy_type = 'PRIMARY' and o.status = 'VERIFIED' and o.verified_at is not null and o.etag is not null
                and lower(o.sha256) = lower(f.sha256) and o.byte_size = f.byte_size
                and a.kind in ('poster', 'poster_vertical')
                and (a.s3_key = ${publication.poster_key} or a.verified_object_key = ${publication.poster_key})
              order by a.created_at desc limit 1
            `;
          } else if (input.role === "TRAILER") {
            assetRows = await sql<AssetRow>`
              select a.s3_key, a.verified_object_key, a.storage_provider, a.storage_bucket, a.storage_verified_at,
                     a.checksum_sha256, a.sha256, a.byte_size, a.content_type, a.storage_business_state, a.restore_state,
                     a.legal_hold, a.commercial_hold, o.status as storage_object_status, o.copy_type as storage_copy_type,
                     o.verified_at as storage_object_verified_at, o.etag as storage_object_etag,
                     o.sha256 as storage_object_sha256, o.byte_size as storage_object_byte_size,
                     f.sha256 as manifest_sha256, f.byte_size as manifest_byte_size, s.title_id as manifest_title_id,
                     exists (
                       select 1 from bridge_dit_copy_verifications cv
                       join bridge_dit_ingest_sessions cs on cs.id = cv.session_id
                       where cv.session_id = o.session_id and cv.copy_type = 'PRIMARY' and cv.verified is true
                         and cv.manifest_sha256 = cs.source_manifest_sha256
                         and cv.file_count = cs.source_file_count and cv.total_bytes = cs.source_total_bytes
                     ) as primary_manifest_verified,
                     ro.bucket_name as recovery_bucket, ro.object_key as recovery_object_key,
                     ro.status as recovery_object_status, ro.copy_type as recovery_copy_type,
                     ro.verified_at as recovery_object_verified_at, ro.etag as recovery_object_etag,
                     ro.sha256 as recovery_object_sha256, ro.byte_size as recovery_object_byte_size,
                     exists (
                       select 1 from bridge_dit_copy_verifications cv
                       join bridge_dit_ingest_sessions cs on cs.id = cv.session_id
                       where cv.session_id = o.session_id and cv.copy_type = 'RECOVERY' and cv.verified is true
                         and cv.manifest_sha256 = cs.source_manifest_sha256
                         and cv.file_count = cs.source_file_count and cv.total_bytes = cs.source_total_bytes
                     ) as recovery_manifest_verified
              from bridge_assets a
              join bridge_dit_storage_objects o on o.id = a.storage_object_id
              join bridge_dit_ingest_sessions s on s.id = o.session_id and s.title_id = a.title_id
              join bridge_dit_ingest_files f on f.session_id = o.session_id and f.relative_path = o.relative_path
              left join bridge_dit_storage_objects ro
                on ro.session_id = o.session_id and ro.relative_path = o.relative_path and ro.copy_type = 'RECOVERY'
              where a.title_id = ${input.bridgeTitleId} and a.kind = 'trailer'
                and o.copy_type = 'PRIMARY' and o.status = 'VERIFIED' and o.verified_at is not null and o.etag is not null
                and lower(o.sha256) = lower(f.sha256) and o.byte_size = f.byte_size
              order by a.created_at desc limit 1
            `;
          } else {
            return Response.json({ error: "Requested asset is not available" }, { status: 404 });
          }

          const asset = assetRows[0];
          const bucket = bridgeEnv.ociBucket();
          const checksum = asset?.checksum_sha256 || "";
          const objectKey = asset?.verified_object_key;
          if (
            !asset || !bucket || asset.storage_provider !== "OCI" || asset.storage_bucket !== bucket ||
            !asset.storage_verified_at || !/^[a-f0-9]{64}$/i.test(checksum) ||
            !Number.isSafeInteger(Number(asset.byte_size)) || Number(asset.byte_size) <= 0 ||
            String(asset.storage_business_state).toUpperCase() !== "ACTIVE" ||
            String(asset.restore_state).toUpperCase() !== "READY" ||
            asset.legal_hold || asset.commercial_hold || !objectKey ||
            !hasVerifiedOciReadback(asset, input.bridgeTitleId)
          ) return Response.json({ error: "Verified OCI Primary asset is unavailable" }, { status: 404 });

          // DIT's recorded SHA-256 is based on a full-byte OCI read-back. Recheck
          // the live object ETag and size before delivery so replacement of the
          // object behind a previously verified key fails closed without
          // downloading a multi-gigabyte master on every range request.
          const liveObject = await verifyObject(objectKey, asset.content_type, bucket);
          if (
            liveObject.byteSize !== Number(asset.byte_size) ||
            !liveObject.etag ||
            liveObject.etag !== asset.storage_object_etag
          ) return Response.json({ error: "OCI Primary object no longer matches verified read-back evidence" }, { status: 404 });

          const liveRecoveryObject = await verifyObject(
            asset.recovery_object_key!,
            asset.content_type,
            asset.recovery_bucket!,
          );
          if (
            liveRecoveryObject.byteSize !== Number(asset.byte_size) ||
            !liveRecoveryObject.etag ||
            liveRecoveryObject.etag !== asset.recovery_object_etag
          ) return Response.json({ error: "OCI Recovery object no longer matches verified read-back evidence" }, { status: 404 });

          const upstream = await fetchObjectResponse(objectKey, bucket, range || undefined);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: upstream.status === 416 ? 416 : 502 });
          }
          const upstreamType = (upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
          const expectedType = (asset.content_type || "").split(";")[0].trim().toLowerCase();
          if (!expectedType || upstreamType !== expectedType) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }
          const headers = new Headers({
            "Content-Type": upstreamType,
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
          });
          return Response.json({ error: "Bridge media delivery unavailable" }, { status: 502 });
        }
      },
    },
  },
});
