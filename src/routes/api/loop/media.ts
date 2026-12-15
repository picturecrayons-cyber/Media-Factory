import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { parseSingleByteRange, verifyLoopMediaSignature } from "@/lib/bridge/loop-media-auth";
import { findCoveringRightsGrant } from "@/lib/bridge/rights-coverage";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { bridgeEnv } from "@/lib/bridge/env";
import { validateLoopCommercialTerms } from "@/lib/bridge/loop-commercial-terms";
import { rewriteLoopHlsPlaylist } from "@/lib/bridge/loop-hls";
import {
  isLoopCatalogManifestConsistent,
  isLoopManifestBoundToPublication,
  parseLoopDestinationManifest,
  resolveLoopManifestAsset,
} from "@/lib/bridge/loop-manifest";

type MediaRole = "MASTER" | "POSTER" | "TRAILER" | "HLS";

type MediaRequest = {
  loopTitleId: string;
  bridgeTitleId: string;
  role: MediaRole;
  resourceId?: string;
  userId: string | null;
  territory: string;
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
          (input.role === "HLS" && (typeof input.resourceId !== "string" || !/^(master|[A-Za-z0-9_-]{1,128})$/.test(input.resourceId))) ||
          ((input.role === "MASTER" || input.role === "HLS") && (typeof input.userId !== "string" || !input.userId))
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
            publication_metadata: unknown;
            loop_metadata: unknown;
          }>`
            select p.authorization_status, p.window_start, p.window_end, p.territories,
                   p.languages, p.exploitation_models, p.revoked_at, p.approved_at,
                   p.rights_grant_id, p.title_license_id, p.metadata as publication_metadata,
                   lt.metadata as loop_metadata,
                   t.status as title_status, t.language, t.master_key, t.poster_key
            from bridge_loop_publications p
            join bridge_titles t on t.id = p.bridge_title_id
            left join loop_titles lt on lt.id = p.loop_title_id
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
            !["LICENSING_READY", "LIVE_FOR_BUYERS", "LICENSED", "DELIVERED"].includes(String(publication.title_status).toUpperCase()) ||
            publication.revoked_at || !publication.approved_at ||
            !publication.window_start || !publication.window_end ||
            new Date(String(publication.window_start)).getTime() > now ||
            new Date(String(publication.window_end)).getTime() <= now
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
            evidence: Array<{ commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number; exploitationModel?: string; agreementVersion?: string } }> | null;
          }>`
            select id, status, territories, languages, media, window_start, window_end, exclusivity, evidence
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
          const grantRecord = grants.find((candidate) => candidate.id === grant.id);
          const grantWindowMatches = Boolean(
            grant.window_start && grant.window_end &&
            new Date(grant.window_start).getTime() <= new Date(publication.window_start).getTime() &&
            new Date(grant.window_end).getTime() >= new Date(publication.window_end).getTime()
          );

          const [license] = await sql<{
            id: string;
            agreement_version: string;
            rights_owner_share_percent: number | string;
            distributor_share_percent: number | string;
            scope: string;
            exclusivity: string;
            approved_rights_model: string;
            approved_term_type: string;
            approved_third_party_distribution_policy: string;
            effective_at: string | Date;
            expires_at: string | Date;
          }>`
            select l.id,l.agreement_version,l.rights_owner_share_percent,l.distributor_share_percent,
              l.scope,l.exclusivity,l.approved_rights_model,l.approved_term_type,
              l.approved_third_party_distribution_policy,l.effective_at,l.expires_at
            from bridge_title_licenses l
            join bridge_title_license_destinations d on d.license_id = l.id
            where l.id = ${publication.title_license_id}
              and l.title_id = ${input.bridgeTitleId}
              and l.rights_grant_id = ${grant.id}
              and l.status in ('APPROVED','AUTHORIZED')
              and l.owner_accepted_at is not null
              and l.approved_at is not null and l.approved_by is not null
              and l.agreement_document_id is not null
              and l.exclusivity in ('EXCLUSIVE','NON_EXCLUSIVE')
              and l.approved_rights_model = case
                when l.exclusivity = 'NON_EXCLUSIVE' then 'DIGITAL_NON_EXCLUSIVE'
                when l.exclusivity = 'EXCLUSIVE' then 'DIGITAL_EXCLUSIVE'
                else null
              end
              and l.approved_term_type = 'FIXED_TERM'
              and l.approved_third_party_distribution_policy = 'BRIDGE_APPROVAL_REQUIRED'
              and l.scope = 'DIGITAL_DISTRIBUTION'
              and l.effective_at <= now() and l.expires_at > now()
              and d.title_id = l.title_id and d.destination = 'CRAYONS_LOOP'
              and d.status = 'AUTHORIZED' and d.authorized_at is not null and d.revoked_at is null
            order by l.approved_at desc limit 1
          `;
          const grantTerms = license
            ? grantRecord?.evidence?.find((entry) => entry?.commercialTerms?.agreementVersion === license.agreement_version)?.commercialTerms
            : undefined;
          const licenseWindowMatches = Boolean(
            license &&
            new Date(license.effective_at).getTime() === new Date(publication.window_start).getTime() &&
            new Date(license.expires_at).getTime() === new Date(publication.window_end).getTime()
          );
          const commercialValidation = validateLoopCommercialTerms(
            input.bridgeTitleId,
            grantTerms,
            ["TVOD"],
            license?.exclusivity,
          );
          const licenseTermsMatch = Boolean(
            license && grantTerms && commercialValidation.valid &&
            Number(license.rights_owner_share_percent) === Number(grantTerms.rightsOwnerSharePct) &&
            Number(license.distributor_share_percent) === Number(grantTerms.distributorSharePct) &&
            Number(grantTerms.rightsOwnerSharePct) + Number(grantTerms.distributorSharePct) === 100 &&
            grantTerms.agreementVersion === license.agreement_version &&
            license.exclusivity === grant.exclusivity
          );
          const licenseValid = Boolean(license && grantWindowMatches && licenseWindowMatches && licenseTermsMatch);
          const packages = await sql<{
            asset_version_ids: string[];
            consumer_metadata: unknown;
            readiness_state: string;
            authorized_by: string | null;
            authorized_at: string | Date | null;
            legal_case_id: string;
          }>`
            select asset_version_ids,consumer_metadata,readiness_state,authorized_by,authorized_at,legal_case_id
            from bridge_destination_packages
            where title_id = ${input.bridgeTitleId}
              and destination = 'CRAYONS_LOOP'
              and rights_grant_id = ${grant.id}
            order by package_version desc limit 1
          `;
          const destinationPackage = packages[0];
          const manifest = parseLoopDestinationManifest(
            destinationPackage?.consumer_metadata,
            destinationPackage?.asset_version_ids,
          );
          const manifestAsset = input.role === "HLS" ? null : resolveLoopManifestAsset(manifest, input.role);
          const hlsResource = input.role === "HLS"
            ? manifest?.hlsPackage?.resources.find((resource) =>
                resource.assetVersionId === (input.resourceId === "master"
                  ? manifest.hlsPackage?.resources.find((item) => item.path === manifest.hlsPackage?.masterPlaylistPath)?.assetVersionId
                  : input.resourceId),
              ) ?? null
            : null;
          const manifestBound = isLoopManifestBoundToPublication(manifest, {
            titleId: input.bridgeTitleId,
            loopTitleId: input.loopTitleId,
            rightsGrantId: grant.id,
            titleLicenseId: license?.id || "",
            territories: publication.territories,
            languages: publication.languages,
            exploitationModels: publication.exploitation_models,
            windowStart: new Date(publication.window_start).toISOString(),
            windowEnd: new Date(publication.window_end).toISOString(),
          });
          const publicationManifestConsistent = isLoopCatalogManifestConsistent(publication.publication_metadata, manifest);
          const catalogManifestConsistent = isLoopCatalogManifestConsistent(publication.loop_metadata, manifest);
          const requestedAsset = input.role === "HLS" ? hlsResource : manifestAsset;
          const qcCase = requestedAsset ? await sql<{ id: string }>`
            select id from bridge_qc_cases
            where id = ${requestedAsset.qcCaseId}
              and title_id = ${input.bridgeTitleId}
              and asset_version_id = ${requestedAsset.assetVersionId}
              and status = 'PASSED' and reviewed_by is not null and reviewed_at is not null
            limit 1
          ` : [];
          const legal = destinationPackage ? await sql<{ ok: boolean }>`
            select exists (
              select 1 from bridge_legal_cases l
              where l.id = ${destinationPackage.legal_case_id}
                and l.title_id = ${input.bridgeTitleId}
                and l.status = 'APPROVED'
                and exists (
                  select 1 from jsonb_array_elements(
                    case when jsonb_typeof(l.evidence)='array' then l.evidence else '[]'::jsonb end
                  ) evidence_item
                  where evidence_item->>'grantId' = ${grant.id}
                )
            ) as ok
          ` : [];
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
            !licenseValid || !destinationPackage ||
            !["AUTHORIZED", "DELIVERED"].includes(destinationPackage.readiness_state) ||
            !destinationPackage.authorized_by || !destinationPackage.authorized_at ||
            !manifest || (input.role === "HLS" ? !hlsResource : !manifestAsset) || !manifestBound ||
            !publicationManifestConsistent || !catalogManifestConsistent || !qcCase[0]?.id || !legal[0]?.ok ||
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

          type AssetRow = {
            asset_version_id: string;
            asset_group: string;
            asset_type: string;
            version: number;
            s3_key: string;
            verified_object_key: string | null;
            storage_provider: string | null;
            storage_bucket: string | null;
            storage_verified_at: string | Date | null;
            checksum_sha256: string | null;
            storage_checksum_sha256: string | null;
            byte_size: number | string | null;
            storage_byte_size: number | string | null;
            content_type: string | null;
            processing_state: string;
            storage_business_state: string;
            restore_state: string;
            legal_hold: boolean;
            commercial_hold: boolean;
          };
          if (!requestedAsset) return Response.json({ error: "Requested media resource is not present in the authorized Loop manifest" }, { status: 404 });
          const assetRows = await sql<AssetRow>`
            select v.id as asset_version_id,v.asset_group,v.asset_type,v.version,v.s3_key,
                   v.checksum_sha256,a.checksum_sha256 as storage_checksum_sha256,
                   v.byte_size,a.byte_size as storage_byte_size,a.content_type,v.processing_state,
                   a.verified_object_key,a.storage_provider,a.storage_bucket,a.storage_verified_at,
                   a.storage_business_state,a.restore_state,a.legal_hold,a.commercial_hold
            from bridge_asset_versions v
            join lateral (
              select a.verified_object_key,a.storage_provider,a.storage_bucket,a.storage_verified_at,
                a.checksum_sha256,a.byte_size,a.content_type,a.storage_business_state,a.restore_state,
                a.legal_hold,a.commercial_hold
              from bridge_assets a
              where a.title_id=v.title_id and a.s3_key=v.s3_key
              order by a.created_at desc limit 1
            ) a on true
            where v.id = ${requestedAsset.assetVersionId}
              and v.title_id = ${input.bridgeTitleId}
            limit 1
          `;
          const asset = assetRows[0];
          const bucket = bridgeEnv.ociBucket();
          const checksum = asset?.checksum_sha256 || "";
          const expectedKey = input.role === "MASTER" ? publication.master_key :
            input.role === "POSTER" ? publication.poster_key : input.role === "HLS" ? asset?.s3_key : null;
          const expectedGroup = input.role === "POSTER" ? "ARTWORK" : "VIDEO";
          const objectKey = asset?.verified_object_key;
          if (
            !asset || !bucket || asset.asset_version_id !== requestedAsset.assetVersionId ||
            asset.asset_group !== expectedGroup || !expectedKey || asset.s3_key !== expectedKey ||
            asset.version !== requestedAsset.version ||
            checksum.toLowerCase() !== requestedAsset.sha256 ||
            Number(asset.byte_size) !== requestedAsset.byteSize ||
            !/^[a-f0-9]{64}$/i.test(checksum) ||
            !Number.isSafeInteger(Number(asset.byte_size)) || Number(asset.byte_size) <= 0 ||
            asset.storage_provider !== "OCI" || asset.storage_bucket !== bucket ||
            asset.verified_object_key !== asset.s3_key || !asset.storage_verified_at ||
            (input.role === "HLS" && (asset.content_type || "").split(";")[0].trim().toLowerCase() !== hlsResource?.contentType) ||
            asset.storage_checksum_sha256?.toLowerCase() !== checksum.toLowerCase() ||
            Number(asset.storage_byte_size) !== Number(asset.byte_size) ||
            String(asset.storage_business_state).toUpperCase() !== "ACTIVE" ||
            String(asset.restore_state).toUpperCase() !== "READY" ||
            asset.legal_hold !== false || asset.commercial_hold !== false || !objectKey
          ) return Response.json({ error: "Exact manifest asset version is not OCI-verified and available" }, { status: 404 });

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
          if (input.role === "HLS" && hlsResource?.kind === "PLAYLIST") {
            const source = await upstream.text();
            const rewritten = manifest?.hlsPackage
              ? rewriteLoopHlsPlaylist(
                  source,
                  hlsResource.path,
                  manifest.hlsPackage,
                  (assetVersionId) => `__BRIDGE_HLS_RESOURCE__/${assetVersionId}`,
                )
              : null;
            if (!rewritten) return Response.json({ error: "HLS playlist references an unapproved package resource" }, { status: 502 });
            return new Response(rewritten, {
              status: 200,
              headers: {
                "Content-Type": "application/vnd.apple.mpegurl",
                "Cache-Control": "private, no-store",
                "Vary": "Authorization",
                "X-Content-Type-Options": "nosniff",
              },
            });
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
