import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { parseSingleByteRange, verifyLoopMediaSignature } from "@/lib/bridge/loop-media-auth";
import { findCoveringRightsGrant } from "@/lib/bridge/rights-coverage";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { bridgeEnv } from "@/lib/bridge/env";
import { createHash } from "node:crypto";
import { rewriteHlsManifestToResourceMarkers, resolveHlsPackageResource } from "@/lib/bridge/hls-manifest";

type MediaRole = "MASTER" | "POSTER" | "TRAILER" | "HLS";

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

function safeHlsResourceId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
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
          (input.role === "HLS" && !safeHlsResourceId(input.resourceId)) ||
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
          if (
            !publication ||
            !["AUTHORIZED", "LIVE"].includes(String(publication.authorization_status).toUpperCase()) ||
            !["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(String(publication.title_status).toUpperCase()) ||
            publication.revoked_at || !publication.approved_at ||
            !publication.window_start ||
            new Date(String(publication.window_start)).getTime() > now ||
            (publication.window_end && new Date(String(publication.window_end)).getTime() <= now)
          ) return Response.json({ error: "Bridge publication is not active" }, { status: 403 });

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
          const grant = findCoveringRightsGrant(grants, {
            destination: "CRAYONS_LOOP",
            territories: [input.territory],
            languages: [publication.language],
            exploitationModels: ["TVOD"],
            windowStart: new Date(publication.window_start).toISOString(),
            windowEnd: publication.window_end ? new Date(publication.window_end).toISOString() : null,
          });
          if (!grant) return Response.json({ error: "Current Bridge rights grant does not cover playback" }, { status: 403 });

          const license = await sql<{ ok: boolean }>`
            select exists (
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
            const primaryBucket = bridgeEnv.ociBucket();
            const recoveryBucket = bridgeEnv.ociRecoveryBucket();
            if (!primaryBucket || !recoveryBucket || primaryBucket === recoveryBucket) {
              return Response.json({ error: "OCI Primary and Recovery are not configured as separate buckets" }, { status: 503 });
            }

            const packages = await sql.query<{
              id: string; package_version: number; status: string; resource_count: number;
            }>(
              "select id, package_version, status, resource_count from bridge_hls_packages where title_id = $1 and status = 'READY' order by package_version desc limit 1",
              [input.bridgeTitleId],
            );
            const hlsPackage = packages[0];
            if (!hlsPackage || hlsPackage.status !== "READY") {
              return Response.json({ error: "A READY Bridge HLS package is required" }, { status: 404 });
            }

            type HlsResourceRow = {
              resource_id: string; title_id: string; resource_kind: string; relative_path: string; is_entrypoint: boolean;
              content_type: string; byte_size: number | string; sha256: string; primary_bucket: string;
              primary_object_key: string; primary_verified_at: string | Date | null;
              recovery_bucket: string; recovery_object_key: string; recovery_verified_at: string | Date | null;
              status: string;
            };
            const resources = await sql.query<HlsResourceRow>(
              "select resource_id, title_id, resource_kind, relative_path, is_entrypoint, content_type, byte_size, sha256, primary_bucket, primary_object_key, primary_verified_at, recovery_bucket, recovery_object_key, recovery_verified_at, status from bridge_hls_package_resources where package_id = $1 and title_id = $2 order by relative_path",
              [hlsPackage.id, input.bridgeTitleId],
            );
            if (!resources.length || resources.length !== Number(hlsPackage.resource_count)) {
              return Response.json({ error: "HLS package resource registry is incomplete" }, { status: 503 });
            }

            const complete = resources.every((resource) =>
              resource.status === "VERIFIED" &&
              resource.primary_bucket === primaryBucket &&
              !!resource.primary_object_key &&
              !!resource.primary_verified_at &&
              resource.recovery_bucket === recoveryBucket &&
              !!resource.recovery_object_key &&
              !!resource.recovery_verified_at &&
              /^[a-f0-9]{64}$/i.test(resource.sha256 || "") &&
              Number.isSafeInteger(Number(resource.byte_size)) &&
              Number(resource.byte_size) > 0 &&
              !!resource.content_type &&
              !!resource.relative_path
            );
            if (!complete) {
              return Response.json({ error: "HLS Primary/Recovery resource verification is incomplete" }, { status: 404 });
            }

            const resource = resolveHlsPackageResource(input.resourceId!, resources);
            if (!resource || resource.title_id !== input.bridgeTitleId) {
              return Response.json({ error: "HLS resource is not registered for this title" }, { status: 404 });
            }

            const upstream = await fetchObjectResponse(resource.primary_object_key, primaryBucket, range || undefined);
            if (!upstream.ok || !upstream.body) {
              await upstream.body?.cancel();
              return new Response(null, { status: upstream.status === 416 ? 416 : 502 });
            }
            const upstreamType = (upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
            const expectedType = resource.content_type.split(";")[0].trim().toLowerCase();
            if (upstreamType !== expectedType) {
              await upstream.body.cancel();
              return new Response(null, { status: 502 });
            }

            const isManifest = /mpegurl/i.test(expectedType) || /manifest|playlist/i.test(resource.resource_kind);
            if (isManifest) {
              if (range) {
                await upstream.body.cancel();
                return new Response(null, { status: 416 });
              }
              const bytes = new Uint8Array(await upstream.arrayBuffer());
              if (bytes.byteLength !== Number(resource.byte_size)) return new Response(null, { status: 502 });
              const digest = createHash("sha256").update(bytes).digest("hex");
              if (digest.toLowerCase() !== resource.sha256.toLowerCase()) return new Response(null, { status: 502 });
              try {
                const manifest = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
                const rewritten = rewriteHlsManifestToResourceMarkers(
                  manifest,
                  resource.relative_path,
                  resources.map((item) => ({ resource_id: item.resource_id, relative_path: item.relative_path })),
                );
                return new Response(rewritten, {
                  status: 200,
                  headers: {
                    "Content-Type": "application/vnd.apple.mpegurl",
                    "Content-Length": String(Buffer.byteLength(rewritten)),
                    "Cache-Control": "private, no-store",
                    "Vary": "Authorization",
                    "Cross-Origin-Resource-Policy": "same-site",
                    "X-Content-Type-Options": "nosniff",
                  },
                });
              } catch {
                return new Response(null, { status: 502 });
              }
            }

            if (![200, 206].includes(upstream.status)) {
              await upstream.body.cancel();
              return new Response(null, { status: 502 });
            }
            if (upstream.status === 200 && Number(upstream.headers.get("content-length")) !== Number(resource.byte_size)) {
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
          };
          let assetRows: AssetRow[];
          if (input.role === "MASTER" && publication.master_key) {
            assetRows = await sql<AssetRow>`
              select s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, byte_size, content_type, storage_business_state, restore_state, legal_hold, commercial_hold
              from bridge_assets
              where title_id = ${input.bridgeTitleId} and kind = 'master'
                and (s3_key = ${publication.master_key} or verified_object_key = ${publication.master_key})
              order by created_at desc limit 1
            `;
          } else if (input.role === "POSTER" && publication.poster_key) {
            assetRows = await sql<AssetRow>`
              select s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, sha256, byte_size, content_type, storage_business_state, restore_state,
                     legal_hold, commercial_hold
              from bridge_assets
              where title_id = ${input.bridgeTitleId}
                and kind in ('poster', 'poster_vertical')
                and (s3_key = ${publication.poster_key} or verified_object_key = ${publication.poster_key})
              order by created_at desc limit 1
            `;
          } else if (input.role === "TRAILER") {
            assetRows = await sql<AssetRow>`
              select s3_key, verified_object_key, storage_provider, storage_bucket, storage_verified_at,
                     checksum_sha256, sha256, byte_size, content_type, storage_business_state, restore_state,
                     legal_hold, commercial_hold
              from bridge_assets
              where title_id = ${input.bridgeTitleId} and kind = 'trailer'
              order by created_at desc limit 1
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
            asset.legal_hold || asset.commercial_hold || !objectKey
          ) return Response.json({ error: "Verified OCI Primary asset is unavailable" }, { status: 404 });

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
