import { createFileRoute } from "@tanstack/react-router";
import {
  parseSingleByteRange,
  verifyLoopMediaSignature,
} from "@/lib/bridge/loop-media-auth";
import {
  fetchObjectResponse,
  signDownload,
  verifyObject,
} from "@/lib/bridge/oci-object-storage.server";
import {
  parObjectMatchesAsset,
  parResponseContentTypeOverride,
  wantsParRedirect,
  withParContentTypeOverride,
} from "@/lib/bridge/loop-media-delivery";
import {
  assetObjectKey,
  isPublicTrailerAsset,
} from "@/lib/bridge/asset-provenance";
import { getSql } from "@/lib/db";

// Coming Soon trailer for the featured slate only — plan-gated.
// Allowlisted slugs, public-trailer assets only — master, private buyer
// screener, documents and every other title are never served here.
// Trailer uploads are stored as `screener` assets in Bridge (the upload
// slot is "Trailer"), so a screener qualifies only when its object key
// names it a trailer and it is trailer-sized (isPublicTrailerAsset) —
// the same rule Loop media uses. Querying kind like '%trailer%' alone
// missed Pranayam 1947's loaded trailer and returned 404. Loop has no loop_titles
// records for these unpublished titles, so its stream-url route cannot
// resolve them; Bridge holds the verified trailer assets. Serving a
// trailer does not imply rights/legal clearance or Loop publication.
//
// Trailer gate (Abijith, 2026-12-20): no subscription, no trailer. Loop
// verifies the viewer's active plan, then signs this request with the
// shared media secret; unsigned/public requests are refused, so this is
// no longer a public URL anyone can open or share.
const FEATURED_TITLES = new Map([
  ["jananam-1947-pranayam-thudarunnu", "cb8c141dc72d727a53a4f35d8851e100"],
  ["pranayam-1947", "f15e0a5385aaf8365f6ad730de747da0"],
  ["malayalakkara-residency", "858f0ec5a11bc9acd2e9c20266541a3a"],
]);
// Trailer assets may sit on a duplicate title record for the same film;
// match the exact film title as well as id/slug (allowlist still applies).
const FEATURED_TITLE_NAMES = new Map([
  ["jananam-1947-pranayam-thudarunnu", "jananam 1947 pranayam thudarunnu"],
  ["pranayam-1947", "pranayam 1947"],
  ["malayalakkara-residency", "malayalakkara residency"],
]);

const MAX_TRAILER_BYTES = 512 * 1024 * 1024;
const ALLOWED_VIDEO_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

export const Route = createFileRoute("/api/public/featured-trailer")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const slug = (
            new URL(request.url).searchParams.get("slug") ?? ""
          )
            .toLowerCase()
            .trim();
          const titleId = FEATURED_TITLES.get(slug);
          const titleName = FEATURED_TITLE_NAMES.get(slug) ?? "";
          if (!titleId) return new Response(null, { status: 404 });

          const secret = process.env.BRIDGE_MEDIA_SHARED_SECRET?.trim() ?? "";
          const timestamp = request.headers.get("x-bridge-timestamp") ?? "";
          const signature = request.headers.get("x-bridge-signature") ?? "";
          if (
            !verifyLoopMediaSignature(
              `featured-trailer:${slug}`,
              timestamp,
              signature,
              secret,
            )
          ) {
            return new Response(
              JSON.stringify({
                error:
                  "Trailers are included with a Crayons Loop plan. Choose a plan to watch.",
                code: "SUBSCRIPTION_REQUIRED",
              }),
              {
                status: 403,
                headers: {
                  "Content-Type": "application/json",
                  "Cache-Control": "private, no-store",
                },
              },
            );
          }

          const range = parseSingleByteRange(request.headers.get("range"));
          if (range === undefined) return new Response(null, { status: 416 });

          const sql = await getSql();
          const rows = await sql<{
            id: string;
            kind: string;
            s3_key: string;
            verified_object_key: string | null;
            content_type: string | null;
            byte_size: number | string;
          }>`
            select a.id, a.kind, a.s3_key, a.verified_object_key, a.content_type, coalesce(a.byte_size, 0) as byte_size
            from bridge_titles t
            join bridge_assets a
              on a.title_id = t.id
             and lower(a.kind) in ('trailer', 'screener')
             and coalesce(a.byte_size, 0) > 0
             and coalesce(a.byte_size, 0) <= ${MAX_TRAILER_BYTES}
             and (
               not (to_jsonb(a) ? 'archived_at')
               or to_jsonb(a)->>'archived_at' is null
             )
            where (t.id = ${titleId} or lower(t.slug) = ${slug} or lower(t.name) = ${titleName})
              and to_jsonb(t)->>'merged_into_title_id' is null
            order by
              (lower(a.kind) = 'trailer') desc,
              (a.verified_object_key is not null) desc,
              (a.storage_verified_at is not null) desc,
              a.created_at desc
            limit 20
          `;

          const picked = rows.find((row) => isPublicTrailerAsset(row));
          const asset = picked
            ? { ...picked, s3_key: assetObjectKey(picked) ?? "" }
            : undefined;
          const rawType =
            asset?.content_type?.split(";")[0]?.trim().toLowerCase() || "";
          const assetType = ALLOWED_VIDEO_TYPES.has(rawType)
            ? rawType
            : "video/mp4";
          if (
            !asset ||
            !ALLOWED_VIDEO_TYPES.has(assetType) ||
            Number(asset.byte_size) > MAX_TRAILER_BYTES
          ) {
            // Reason-only log (no object key): a silent 404 here showed
            // in Loop as "Trailer couldn't start" with no trace
            // (Malayalakkara, 2026-12-27).
            console.warn("[bridge] featured trailer unavailable", {
              slug,
              reason: !asset ? "no_public_trailer_asset" : "asset_rejected",
              candidateRows: rows.length,
              candidateKinds: rows.map((row) => row.kind),
            });
            return new Response(null, { status: 404 });
          }

          // Direct OCI delivery (Malayalakkara, 2026-12-27): proxying
          // trailer bytes OCI -> Bridge function -> Loop function ->
          // phone capped throughput and held functions until the 300s
          // platform timeout. Jananam's published trailer already
          // ranges directly from OCI via a short-lived PAR; do the
          // same here when Loop asks. All gates above (allowlist,
          // signed plan request, public-trailer asset) already passed;
          // the PAR lives 15 minutes, matching Loop's trailer token.
          // Any PAR failure falls through to the proxy path below.
          if (
            wantsParRedirect(
              "TRAILER",
              request.headers.get("x-bridge-delivery"),
            )
          ) {
            try {
              const live = await verifyObject(asset.s3_key);
              if (
                !parObjectMatchesAsset({
                  role: "TRAILER",
                  recordedByteSize: asset.byte_size,
                  recordedContentType: asset.content_type,
                  liveByteSize: live.byteSize,
                  liveContentType: live.contentType,
                }) ||
                live.byteSize > MAX_TRAILER_BYTES
              ) {
                throw new Error("PAR object does not match trailer record");
              }
              const signed = await signDownload({
                key: asset.s3_key,
                expiresIn: 15 * 60,
              });
              const contentTypeOverride = parResponseContentTypeOverride({
                recordedContentType: asset.content_type,
                liveContentType: live.contentType,
              });
              const deliveryUrl = withParContentTypeOverride(
                signed.url,
                contentTypeOverride,
              );
              if (contentTypeOverride) {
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
                if (!overrideHonoured) {
                  throw new Error(
                    "PAR content-type override not honoured by OCI",
                  );
                }
              }
              console.info("[bridge] featured trailer delivery", {
                slug,
                mode: "par-redirect",
                byteSize: live.byteSize,
              });
              return new Response(null, {
                status: 302,
                headers: {
                  Location: deliveryUrl,
                  "Cache-Control": "private, no-store",
                  "Referrer-Policy": "no-referrer",
                },
              });
            } catch (parError) {
              console.warn(
                "[bridge] featured trailer PAR unavailable, streaming",
                {
                  slug,
                  errorType:
                    parError instanceof Error ? parError.name : "unknown",
                },
              );
            }
          }

          const etag = `"trailer-${asset.id}-${asset.byte_size}"`;
          if (!range && request.headers.get("if-none-match") === etag) {
            return new Response(null, {
              status: 304,
              headers: {
                ETag: etag,
                "Cache-Control": "private, no-store",
                "Cross-Origin-Resource-Policy": "same-site",
              },
            });
          }

          const upstream = await fetchObjectResponse(
            asset.s3_key,
            undefined,
            range || undefined,
          );
          if ((!upstream.ok && upstream.status !== 206) || !upstream.body) {
            console.warn("[bridge] featured trailer upstream failed", {
              slug,
              upstreamStatus: upstream.status,
            });
            await upstream.body?.cancel();
            return new Response(null, {
              status: upstream.status === 416 ? 416 : 502,
            });
          }

          const rangeTotal = Number(
            upstream.headers.get("content-range")?.split("/")[1] ?? "",
          );
          const upstreamLength = Number(
            upstream.headers.get("content-length") ?? "",
          );
          if (
            (rangeTotal > 0 && rangeTotal > MAX_TRAILER_BYTES) ||
            (!range && upstreamLength > MAX_TRAILER_BYTES)
          ) {
            await upstream.body.cancel();
            return new Response(null, { status: 404 });
          }

          const upstreamType = (upstream.headers.get("content-type") ?? "")
            .split(";")[0]
            .trim()
            .toLowerCase();
          const servedType = ALLOWED_VIDEO_TYPES.has(upstreamType)
            ? upstreamType
            : assetType;

          const headers = new Headers({
            "Content-Type": servedType,
            "Accept-Ranges": "bytes",
            // Plan-gated playback: never CDN/browser-cache trailer bytes.
            "Cache-Control": "private, no-store",
            "Referrer-Policy": "no-referrer",
            ETag: etag,
            "Cross-Origin-Resource-Policy": "same-site",
            "X-Content-Type-Options": "nosniff",
          });
          for (const name of ["content-length", "content-range"]) {
            const value = upstream.headers.get(name);
            if (value) headers.set(name, value);
          }
          if (!headers.has("content-length") && !range) {
            if (Number(asset.byte_size) > 0) headers.set("Content-Length", String(asset.byte_size));
          }

          return new Response(upstream.body, {
            status: upstream.status === 206 ? 206 : 200,
            headers,
          });
        } catch (error) {
          console.error("[bridge] featured trailer proxy failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return new Response(null, { status: 502 });
        }
      },
    },
  },
});
