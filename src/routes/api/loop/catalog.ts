import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "@/lib/bridge/env";
import { handleLoopCatalogRequest } from "@/lib/bridge/loop-catalog";
import { supabaseRest } from "@/lib/bridge/supabase-http";

async function fetchRowsHttp(): Promise<Record<string, unknown>[]> {
  // Bridge Supabase Edge Function loop-public-catalog runs inside the
  // Bridge project with its own service-role key and returns the same
  // authorized projection. Use it when pg and direct REST both fail
  // (Worker SUPABASE_SECRET_KEY currently rejected as invalid API key).
  const base = (
    process.env.SUPABASE_URL || "https://mlmgugivsyoxzdgwkbpu.supabase.co"
  ).replace(/\/$/, "");
  const edge = await fetch(`${base}/functions/v1/loop-public-catalog`);
  if (edge.ok) {
    const data = (await edge.json()) as {
      titles?: Record<string, unknown>[];
    };
    if (Array.isArray(data.titles)) return data.titles;
  }
  const rows = await supabaseRest<Record<string, unknown>[]>(
    "rpc/public_loop_catalog",
    { method: "POST", body: {} },
  );
  const out: Record<string, unknown>[] = [];
  for (const row of rows) {
    const titleId = String(row.bridge_title_id ?? "");
    const enc = encodeURIComponent(titleId);
    const [titles, qc, legal, assets] = await Promise.all([
      supabaseRest<Record<string, unknown>[]>(
        `bridge_titles?id=eq.${enc}&select=synopsis,long_synopsis,original_title,genres,credits`,
      ),
      supabaseRest<Record<string, unknown>[]>(
        `bridge_qc_cases?title_id=eq.${enc}&status=eq.PASSED&select=id&limit=1`,
      ),
      supabaseRest<Record<string, unknown>[]>(
        `bridge_legal_cases?title_id=eq.${enc}&status=eq.APPROVED&select=id&limit=1`,
      ),
      supabaseRest<Record<string, unknown>[]>(
        `bridge_assets?title_id=eq.${enc}&select=kind,storage_provider,storage_bucket,verified_object_key,storage_verified_at,checksum_sha256,byte_size`,
      ),
    ]);
    const verified = (kinds: string[]) =>
      assets.some(
        (a) =>
          kinds.includes(String(a.kind)) &&
          a.storage_provider === "OCI" &&
          String(a.storage_bucket ?? "").trim() !== "" &&
          String(a.verified_object_key ?? "").trim() !== "" &&
          a.storage_verified_at != null &&
          /^[a-f0-9]{64}$/.test(String(a.checksum_sha256 ?? "")) &&
          Number(a.byte_size ?? 0) > 0,
      );
    const t = titles[0] ?? {};
    out.push({
      ...row,
      bridge_synopsis: t.synopsis ?? null,
      long_synopsis: t.long_synopsis ?? null,
      original_title: t.original_title ?? null,
      genres: t.genres ?? null,
      credits: t.credits ?? null,
      metadata_verified: qc.length > 0 && legal.length > 0,
      poster_verified: verified(["poster", "poster_vertical"]),
      backdrop_verified: verified([
        "backdrop_horizontal",
        "poster_horizontal",
        "thumbnail",
      ]),
    });
  }
  return out;
}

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
            // Edge Function first: pg sockets terminate on Workers and
            // 3 retries delayed every catalogue load (~3.2s) and caused
            // client disconnects. pg remains fallback only.
            try {
              return await fetchRowsHttp();
            } catch (httpError) {
              console.error(
                "[bridge] catalog HTTP/Edge failed, pg fallback " +
                  (httpError instanceof Error ? httpError.message.slice(0, 200) : "unknown"),
              );
            }
            try {
              const sql = await getSql();
              return await sql<Record<string, unknown>>`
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
            } catch (error) {
              console.error(
                "[bridge] catalog pg fallback failed " +
                  (error instanceof Error ? error.message.slice(0, 200) : "unknown"),
              );
              throw error;
            }
          },
        }),
    },
  },
});
