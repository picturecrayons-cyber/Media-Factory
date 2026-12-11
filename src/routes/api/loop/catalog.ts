import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "@/lib/bridge/env";

type AssetVerificationRow = {
  loop_title_id: string;
  bridge_title_id: string;
  poster_verified: boolean;
  master_verified: boolean;
  trailer_verified: boolean;
};

type PublicLoopCatalogRow = {
  id: string;
  bridge_title_id: string | null;
  slug: string | null;
  title: string | null;
  synopsis: string | null;
  description: string | null;
  content_type: string | null;
  language: string | null;
  year: number | null;
  duration_minutes: number | null;
  maturity_rating: string | null;
  director: string | null;
  is_original: boolean | null;
  original_badge: string | null;
  status: string | null;
  listed: boolean | null;
  published: boolean | null;
  featured: boolean | null;
  access_tier: string | null;
  tvod_rental_price: number | string | null;
  poster_available: boolean | null;
  backdrop_available: boolean | null;
  trailer_available: boolean | null;
};

/**
 * Server-to-server read-only projection. The database RPC is the sole
 * publication authority; this route exposes presentation metadata only.
 * Vercel Preview protection remains enabled.
 */
export const Route = createFileRoute("/api/loop/catalog")({
  server: {
    handlers: {
      GET: async () => {
        const headers = {
          "Cache-Control": "private, no-store, max-age=0",
          "X-Robots-Tag": "noindex, nofollow",
        };

        try {
          const sql = await getSql();
          const rows = await sql<PublicLoopCatalogRow>`select * from public.public_loop_catalog()`;
          const candidates = rows.filter((row) =>
            typeof row.id === 'string' &&
            typeof row.slug === 'string' &&
            typeof row.title === 'string' &&
            typeof row.bridge_title_id === 'string'
          );
          const bucket = bridgeEnv.ociBucket();
          if (!bucket || candidates.length === 0) {
            return Response.json(
              { success: true, source: 'crayons-bridge', count: 0, titles: [] },
              { status: 200, headers },
            );
          }

          // The SQL publication RPC authorizes the title. This second server-side
          // gate ensures the exact published poster and master also satisfy the
          // OCI Primary delivery contract used by /api/loop/media.
          const pairConditions = candidates.map((_, index) =>
            '(p.loop_title_id::text = $' + (index * 2 + 1) + ' and p.bridge_title_id::text = $' + (index * 2 + 2) + ')'
          ).join(' or ');
          const params: unknown[] = candidates.flatMap((row) => [row.id, row.bridge_title_id]);
          const bucketParam = '$' + (params.length + 1);
          params.push(bucket);
          const assetQuery = [
            'with active_publications as (',
            '  select distinct on (p.loop_title_id, p.bridge_title_id)',
            '    p.loop_title_id::text as loop_title_id, p.bridge_title_id::text as bridge_title_id, p.poster_key, p.master_key',
            '  from public.bridge_loop_publications p',
            '  where (' + pairConditions + ') and p.revoked_at is null and lower(p.authorization_status) = \'authorized\'',
            '  order by p.loop_title_id, p.bridge_title_id, p.approved_at desc nulls last',
            ')',
            'select p.loop_title_id, p.bridge_title_id,',
            '  exists (select 1 from public.bridge_assets a where a.title_id::text = p.bridge_title_id',
            "    and a.kind in ('poster','poster_vertical') and (a.s3_key = p.poster_key or a.verified_object_key = p.poster_key)",
            "    and a.storage_provider = 'OCI' and a.storage_bucket = " + bucketParam,
            "    and a.storage_verified_at is not null and a.checksum_sha256 ~ '^[a-f0-9]{64}$' and a.byte_size > 0",
            "    and upper(coalesce(a.storage_business_state,'')) = 'ACTIVE' and upper(coalesce(a.restore_state,'')) = 'READY'",
            '    and coalesce(a.legal_hold,false) = false and coalesce(a.commercial_hold,false) = false',
            "    and a.verified_object_key is not null and lower(coalesce(a.content_type,'')) like 'image/%'",
            '  ) as poster_verified,',
            '  exists (select 1 from public.bridge_assets a where a.title_id::text = p.bridge_title_id',
            "    and a.kind = 'master' and (a.s3_key = p.master_key or a.verified_object_key = p.master_key)",
            "    and a.storage_provider = 'OCI' and a.storage_bucket = " + bucketParam,
            "    and a.storage_verified_at is not null and a.checksum_sha256 ~ '^[a-f0-9]{64}$' and a.byte_size > 0",
            "    and upper(coalesce(a.storage_business_state,'')) = 'ACTIVE' and upper(coalesce(a.restore_state,'')) = 'READY'",
            '    and coalesce(a.legal_hold,false) = false and coalesce(a.commercial_hold,false) = false',
            "    and a.verified_object_key is not null and (lower(coalesce(a.content_type,'')) like 'video/%' or lower(coalesce(a.content_type,'')) in ('application/vnd.apple.mpegurl','application/x-mpegurl'))",
            '  ) as master_verified,',
            '  exists (select 1 from public.bridge_assets a where a.title_id::text = p.bridge_title_id',
            "    and a.kind = 'trailer' and a.storage_provider = 'OCI' and a.storage_bucket = " + bucketParam,
            "    and a.storage_verified_at is not null and a.checksum_sha256 ~ '^[a-f0-9]{64}$' and a.byte_size > 0",
            "    and upper(coalesce(a.storage_business_state,'')) = 'ACTIVE' and upper(coalesce(a.restore_state,'')) = 'READY'",
            '    and coalesce(a.legal_hold,false) = false and coalesce(a.commercial_hold,false) = false',
            "    and a.verified_object_key is not null and (lower(coalesce(a.content_type,'')) like 'video/%' or lower(coalesce(a.content_type,'')) in ('application/vnd.apple.mpegurl','application/x-mpegurl'))",
            '  ) as trailer_verified',
            'from active_publications p',
          ].join('\n');
          const assetRows = await sql.query<AssetVerificationRow>(assetQuery, params);
          const verifiedPairs = new Map(assetRows.map((asset) => [
            asset.loop_title_id + ':' + asset.bridge_title_id,
            asset,
          ]));
          const titles = candidates
            .filter((row) => {
              const assets = verifiedPairs.get(row.id + ':' + row.bridge_title_id);
              return assets?.poster_verified === true && assets?.master_verified === true;
            })
            .map((row) => {
              const assets = verifiedPairs.get(row.id + ':' + row.bridge_title_id);
              return {
                id: row.id,
                bridge_title_id: row.bridge_title_id,
                slug: row.slug,
                title: row.title,
                synopsis: row.synopsis,
                description: row.description,
                content_type: row.content_type,
                language: row.language,
                year: row.year,
                duration_minutes: row.duration_minutes,
                maturity_rating: row.maturity_rating,
                director: row.director,
                is_original: row.is_original === true,
                original_badge: row.original_badge,
                status: row.status,
                listed: row.listed === true,
                published: row.published === true,
                featured: row.featured === true,
                access_tier: row.access_tier,
                tvod_rental_price: row.tvod_rental_price,
                poster_available: true,
                backdrop_available: false,
                trailer_available: row.trailer_available === true && assets?.trailer_verified === true,
                playback_available: false,
              };
            });

          return Response.json(
            { success: true, source: "crayons-bridge", count: titles.length, titles },
            { status: 200, headers },
          );
        } catch (error) {
          console.error("[bridge-loop-catalog] read failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json(
            { success: false, code: "BRIDGE_PUBLIC_CATALOG_UNAVAILABLE" },
            { status: 503, headers },
          );
        }
      },
    },
  },
});
