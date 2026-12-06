import { createFileRoute } from "@tanstack/react-router";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { getSql } from "@/lib/db";

const ALLOWED_VIDEO_TYPES = new Set([
  "video/mp4",
 ]);
const MAX_RANGE_HEADER = 256;

type GrantEvidence = Record<string, unknown> & {
  commercialTerms?: { rightsOwnerSharePct?: number; distributorSharePct?: number };
};

function hasVerifiedEvidence(value: unknown, types: string[]) {
  if (!Array.isArray(value)) return false;
  return value.some((item) => {
    if (!item || typeof item !== "object") return false;
    const row = item as Record<string, unknown>;
    return types.includes(String(row.type ?? "").toUpperCase()) &&
      row.verificationStatus === "VERIFIED" &&
      typeof row.documentId === "string" && row.documentId.trim().length > 0 &&
      typeof row.verifiedBy === "string" && row.verifiedBy.trim().length > 0;
  });
}

export const Route = createFileRoute("/api/loop/playback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const authorization = request.headers.get("authorization") ?? "";
          const bearerToken = /^Bearer\s+(.+)$/i.exec(authorization)?.[1];
          if (!bearerToken) return Response.json({ error: "Unauthorized" }, { status: 401 });

          // Verify the viewer's Supabase session independently in Bridge.
          // No Bridge staff role or service-role credential is accepted as a playback bypass.
          const viewer = await requireUser(bearerToken);
          const titleId = new URL(request.url).searchParams.get("titleId");
          if (!titleId || titleId.length > 128) {
            return Response.json({ error: "Invalid title" }, { status: 400 });
          }

          const range = request.headers.get("range");
          if (range && (range.length > MAX_RANGE_HEADER || !/^bytes=\d*-\d*$/.test(range))) {
            return Response.json({ error: "Invalid range" }, { status: 416 });
          }

          const sql = await getSql();
          const rows = await sql<{
            bridge_title_id: string;
            title_status: string;
            master_key: string | null;
            language: string;
            loop_status: string;
            access_tier: string;
            listed: boolean;
            published: boolean;
            authorization_status: string;
            publication_start: string | Date | null;
            publication_end: string | Date | null;
            territories: string[];
            languages: string[];
            exploitation_models: string[];
            grant_id: string;
            grant_status: string;
            grant_start: string | Date | null;
            grant_end: string | Date | null;
            grant_evidence: GrantEvidence[] | null;
            legal_approved: boolean;
            qc_approved: boolean;
            ott_status: string | null;
            packaging_status: string | null;
            curation_status: string | null;
            delivery_status: string | null;
            asset_key: string | null;
            asset_content_type: string | null;
            asset_byte_size: number | string | null;
            entitlement_id: string | null;
          }>`
            select
              t.id as bridge_title_id,
              t.status as title_status,
              t.master_key,
              t.language,
              l.status as loop_status,
              l.access_tier,
              coalesce((to_jsonb(l)->>'is_listed')::boolean, (to_jsonb(l)->>'listed')::boolean, false) as listed,
              coalesce((to_jsonb(l)->>'is_published')::boolean, (to_jsonb(l)->>'published')::boolean, false) as published,
              p.authorization_status,
              p.window_start as publication_start,
              p.window_end as publication_end,
              p.territories,
              p.languages,
              p.exploitation_models,
              rg.id::text as grant_id,
              rg.status as grant_status,
              rg.window_start as grant_start,
              rg.window_end as grant_end,
              rg.evidence as grant_evidence,
              exists (
                select 1 from bridge_legal_cases lc
                where lc.title_id = t.id
                  and lc.status = 'APPROVED'
                  and lc.rights_grant_id = rg.id
                  and lc.evidence->0->>'grantId' = rg.id::text
              ) as legal_approved,
              exists (
                select 1 from bridge_qc_cases q
                where q.title_id = t.id
                  and q.status = 'PASSED'
                  and q.asset_version_id = a.asset_version_id
                  and a.asset_version_id is not null
                  and q.reviewer_findings->0->>'masterKey' = t.master_key
                  and q.reviewer_findings->0->>'posterKey' = t.poster_key
              ) as qc_approved,
              g.ott_preparation_status as ott_status,
              g.packaging_status,
              g.curation_status,
              g.delivery_status,
              a.s3_key as asset_key,
              a.content_type as asset_content_type,
              a.byte_size as asset_byte_size,
              e.id::text as entitlement_id
            from loop_titles l
            join bridge_titles t on t.id = l.bridge_title_id
            join bridge_loop_publications p
              on p.loop_title_id = l.id
             and p.bridge_title_id = t.id
            join bridge_rights_grants rg
              on rg.id::text = coalesce(p.rights_grant_id::text, p.metadata->>'rightsGrantId')
             and rg.title_id = t.id
            left join bridge_title_gate_certifications g on g.title_id = t.id
            left join bridge_assets a
              on a.title_id = t.id
             and a.s3_key = t.master_key
             and a.byte_size > 0
             and a.storage_provider = 'OCI'
             and a.storage_verified_at is not null
             and a.checksum_sha256 ~ '^[a-fA-F0-9]{64}
              on e.title_id = l.id
             and e.user_id = ${viewer.id}::uuid
             and e.access_type = 'RENTAL'
             and e.status = 'ACTIVE'
             and e.expires_at > now()
             and nullif(trim(e.payment_transaction_id), '') is not null
            where (l.id::text = ${titleId} or l.slug = ${titleId})
              and p.destination = 'CRAYONS_LOOP'
              and p.revoked_at is null
              and p.approved_at is not null
              and t.poster_key is not null
            limit 1
          `;

          const row = rows[0];
          const now = Date.now();
          const activeWindow = (start: string | Date | null, end: string | Date | null) =>
            Boolean(start && end && new Date(start).getTime() <= now && new Date(end).getTime() > now);
          if (
            !row ||
            !["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(row.title_status) ||
            row.loop_status !== "approved" || row.access_tier !== "TVOD" ||
            !row.listed || !row.published ||
            !["authorized", "live"].includes(row.authorization_status.toLowerCase()) ||
            !row.territories?.includes("WORLDWIDE") ||
            !row.languages?.some((value) => value.toUpperCase() === row.language.toUpperCase()) ||
            !row.exploitation_models?.includes("TVOD") ||
            row.grant_status !== "VALID" ||
            !activeWindow(row.publication_start, row.publication_end) ||
            !activeWindow(row.grant_start, row.grant_end) ||
            !row.legal_approved || !row.qc_approved ||
            row.ott_status !== "READY" || row.packaging_status !== "COMPLETE" ||
            row.curation_status !== "APPROVED" || row.delivery_status !== "READY" ||
            !row.master_key || row.asset_key !== row.master_key ||
            !row.asset_content_type || !ALLOWED_VIDEO_TYPES.has(row.asset_content_type.toLowerCase()) ||
            !row.asset_byte_size || Number(row.asset_byte_size) <= 0
          ) {
            return new Response(null, { status: 404 });
          }

          if (!hasVerifiedEvidence(row.grant_evidence, [
            "SIGNED_DISTRIBUTION_AGREEMENT",
            "EXECUTED_DISTRIBUTION_AGREEMENT",
          ]) || !hasVerifiedEvidence(row.grant_evidence, [
            "VERIFIED_CHAIN_OF_TITLE",
            "VERIFIED_OWNERSHIP_DOCUMENT",
          ])) {
            return new Response(null, { status: 404 });
          }

          const commercialTerms = (row.grant_evidence ?? [])
            .find((item) => item.commercialTerms)?.commercialTerms;
          if (commercialTerms?.rightsOwnerSharePct !== 80 ||
              commercialTerms?.distributorSharePct !== 20) {
            return new Response(null, { status: 404 });
          }

          // A valid Bridge publication does not replace the viewer's own paid rental.
          if (!row.entitlement_id) {
            return Response.json({ error: "Active rental entitlement required" }, { status: 403 });
          }

          const upstream = await fetchObjectResponse(row.master_key, undefined, range ?? undefined);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: upstream.status === 416 ? 416 : 502 });
          }

          const upstreamType = (upstream.headers.get("content-type") ?? "")
            .split(";")[0].trim().toLowerCase();
          const upstreamLength = upstream.headers.get("content-length");
          const expectedSize = Number(row.asset_byte_size);
          const contentRange = upstream.headers.get("content-range");
          const totalRangeSize = contentRange && /\\/(\\d+)$/.exec(contentRange)?.[1];
          const lengthIsValid = range
            ? upstream.status === 206 && Boolean(contentRange) && Number(totalRangeSize) === expectedSize
            : upstream.status === 200 && Number(upstreamLength) === expectedSize;
          if (upstreamType !== row.asset_content_type.toLowerCase() || !lengthIsValid) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          const headers = new Headers({
            "Content-Type": upstreamType,
            "Cache-Control": "private, no-store",
            "Vary": "Authorization",
            "Accept-Ranges": "bytes",
            "Cross-Origin-Resource-Policy": "same-origin",
            "X-Content-Type-Options": "nosniff",
          });
          for (const name of ["content-length", "content-range"]) {
            const value = upstream.headers.get(name);
            if (value) headers.set(name, value);
          }
          return new Response(upstream.body, { status: upstream.status, headers });
        } catch (error) {
          if (error instanceof UnauthorizedError) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }
          console.error("[bridge] loop playback proxy failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json({ error: "Playback unavailable" }, { status: 502 });
        }
      },
    },
  },
});

             and coalesce(a.legal_hold, false) = false
             and coalesce(a.commercial_hold, false) = false
             and (
               not (to_jsonb(a) ? 'storage_business_state')
               or to_jsonb(a)->>'storage_business_state' = 'ACTIVE'
             )
             and (
               not (to_jsonb(a) ? 'restore_state')
               or to_jsonb(a)->>'restore_state' = 'READY'
             )
            left join loop_user_tvod_entitlements e
              on e.title_id = l.id
             and e.user_id = ${viewer.id}::uuid
             and e.access_type = 'RENTAL'
             and e.status = 'ACTIVE'
             and e.expires_at > now()
             and nullif(trim(e.payment_transaction_id), '') is not null
            where (l.id::text = ${titleId} or l.slug = ${titleId})
              and p.destination = 'CRAYONS_LOOP'
            limit 1
          `;

          const row = rows[0];
          const now = Date.now();
          const activeWindow = (start: string | Date | null, end: string | Date | null) =>
            Boolean(start && end && new Date(start).getTime() <= now && new Date(end).getTime() > now);
          if (
            !row ||
            !["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(row.title_status) ||
            row.loop_status !== "approved" || row.access_tier !== "TVOD" ||
            !row.listed || !row.published ||
            !["authorized", "live"].includes(row.authorization_status.toLowerCase()) ||
            !row.territories?.includes("WORLDWIDE") ||
            !row.languages?.some((value) => value.toUpperCase() === row.language.toUpperCase()) ||
            !row.exploitation_models?.includes("TVOD") ||
            row.grant_status !== "VALID" ||
            !activeWindow(row.publication_start, row.publication_end) ||
            !activeWindow(row.grant_start, row.grant_end) ||
            !row.legal_approved || !row.qc_approved ||
            row.ott_status !== "READY" || row.packaging_status !== "COMPLETE" ||
            row.curation_status !== "APPROVED" || row.delivery_status !== "READY" ||
            !row.master_key || row.asset_key !== row.master_key ||
            !row.asset_content_type || !ALLOWED_VIDEO_TYPES.has(row.asset_content_type.toLowerCase()) ||
            !row.asset_byte_size || Number(row.asset_byte_size) <= 0
          ) {
            return new Response(null, { status: 404 });
          }

          if (!hasVerifiedEvidence(row.grant_evidence, [
            "SIGNED_DISTRIBUTION_AGREEMENT",
            "EXECUTED_DISTRIBUTION_AGREEMENT",
          ]) || !hasVerifiedEvidence(row.grant_evidence, [
            "VERIFIED_CHAIN_OF_TITLE",
            "VERIFIED_OWNERSHIP_DOCUMENT",
          ])) {
            return new Response(null, { status: 404 });
          }

          const commercialTerms = (row.grant_evidence ?? [])
            .find((item) => item.commercialTerms)?.commercialTerms;
          if (commercialTerms?.rightsOwnerSharePct !== 80 ||
              commercialTerms?.distributorSharePct !== 20) {
            return new Response(null, { status: 404 });
          }

          // A valid Bridge publication does not replace the viewer's own paid rental.
          if (!row.entitlement_id) {
            return Response.json({ error: "Active rental entitlement required" }, { status: 403 });
          }

          const upstream = await fetchObjectResponse(row.master_key, undefined, range ?? undefined);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: upstream.status === 416 ? 416 : 502 });
          }

          const upstreamType = (upstream.headers.get("content-type") ?? "")
            .split(";")[0].trim().toLowerCase();
          const upstreamLength = upstream.headers.get("content-length");
          const expectedSize = Number(row.asset_byte_size);
          const contentRange = upstream.headers.get("content-range");
          const totalRangeSize = contentRange && /\\/(\\d+)$/.exec(contentRange)?.[1];
          const lengthIsValid = range
            ? upstream.status === 206 && Boolean(contentRange) && Number(totalRangeSize) === expectedSize
            : upstream.status === 200 && Number(upstreamLength) === expectedSize;
          if (upstreamType !== row.asset_content_type.toLowerCase() || !lengthIsValid) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          const headers = new Headers({
            "Content-Type": upstreamType,
            "Cache-Control": "private, no-store",
            "Vary": "Authorization",
            "Accept-Ranges": "bytes",
            "Cross-Origin-Resource-Policy": "same-origin",
            "X-Content-Type-Options": "nosniff",
          });
          for (const name of ["content-length", "content-range"]) {
            const value = upstream.headers.get(name);
            if (value) headers.set(name, value);
          }
          return new Response(upstream.body, { status: upstream.status, headers });
        } catch (error) {
          if (error instanceof UnauthorizedError) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }
          console.error("[bridge] loop playback proxy failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json({ error: "Playback unavailable" }, { status: 502 });
        }
      },
    },
  },
});
