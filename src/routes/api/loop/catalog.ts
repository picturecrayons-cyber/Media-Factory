import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "@/lib/bridge/env";
import { handleLoopCatalogRequest } from "@/lib/bridge/loop-catalog";

// Read-only: rows come only from the Bridge-authorized public
// catalogue projection; each row is enriched server-side with the
// canonical Bridge metadata and strict artwork-provenance flags.
// Enrichment fields are stripped by the allowlist projection in
// loop-catalog.ts and never reach Loop. No Bridge data is written.
export const Route = createFileRoute("/api/loop/catalog")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        handleLoopCatalogRequest(request, {
          secret: bridgeEnv.loopCatalogSharedSecret(),
          fetchRows: async () => {
            const sql = await getSql();
            return sql<Record<string, unknown>>`
              select c.*,
                b.synopsis as bridge_synopsis,
                b.long_synopsis,
                b.original_title,
                b.genres,
                b.credits,
                (
                  exists (select 1 from bridge_qc_cases q
                    where q.title_id = b.id and q.status = 'PASSED')
                  and exists (select 1 from bridge_legal_cases l
                    where l.title_id = b.id and l.status = 'APPROVED')
                ) as metadata_verified,
                exists (
                  select 1 from bridge_assets a
                  where a.title_id = b.id
                    and a.kind in ('poster', 'poster_vertical')
                    and a.storage_provider = 'OCI'
                    and nullif(trim(a.storage_bucket), '') is not null
                    and nullif(trim(a.verified_object_key), '') is not null
                    and a.storage_verified_at is not null
                    and a.checksum_sha256 ~ '^[a-f0-9]{64}$'
                    and coalesce(a.byte_size, 0) > 0
                ) as poster_verified,
                exists (
                  select 1 from bridge_assets a
                  where a.title_id = b.id
                    and a.kind in ('backdrop_horizontal', 'poster_horizontal', 'thumbnail')
                    and a.storage_provider = 'OCI'
                    and nullif(trim(a.storage_bucket), '') is not null
                    and nullif(trim(a.verified_object_key), '') is not null
                    and a.storage_verified_at is not null
                    and a.checksum_sha256 ~ '^[a-f0-9]{64}$'
                    and coalesce(a.byte_size, 0) > 0
                ) as backdrop_verified
              from public.public_loop_catalog() c
              join bridge_titles b on b.id = c.bridge_title_id`;
          },
        }),
    },
  },
});
