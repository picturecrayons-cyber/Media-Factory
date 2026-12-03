import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";

// Public, read-only Bridge → Loop contract. This endpoint returns only consumer-safe
// metadata for titles that have an active, evidence-bound Loop publication.
// Never return asset object keys, private evidence, owner IDs, or reviewer notes.
const PUBLIC_LOOP_CATALOG_SQL = `
  select
    l.id::text as id,
    l.slug,
    l.title,
    coalesce(l.synopsis, t.synopsis, '') as synopsis,
    coalesce(nullif(to_jsonb(l)->>'content_type', ''), t.content_type, 'Film') as content_type,
    coalesce(nullif(to_jsonb(l)->>'language', ''), t.language, '') as language,
    coalesce(nullif(to_jsonb(l)->>'year', '')::integer, nullif(to_jsonb(l)->>'release_year', '')::integer, t.year) as year,
    coalesce(nullif(to_jsonb(l)->>'duration_minutes', '')::integer, nullif(to_jsonb(l)->>'runtime_minutes', '')::integer, t.runtime_minutes) as duration_minutes,
    coalesce(nullif(to_jsonb(l)->>'maturity_rating', ''), nullif(to_jsonb(l)->>'age_rating', ''), 'U') as maturity_rating,
    coalesce(to_jsonb(l)->'genres', '[]'::jsonb) as genres,
    coalesce(nullif(to_jsonb(l)->>'access_tier', ''), 'TVOD') as access_tier,
    coalesce(nullif(to_jsonb(l)->>'featured', '')::boolean, false) as featured,
    coalesce(to_jsonb(l)->>'poster_path', to_jsonb(l)->>'poster_url') is not null as poster_available,
    coalesce(to_jsonb(l)->>'trailer_path', to_jsonb(l)->>'trailer_url') is not null as trailer_available
  from public.loop_titles l
  join public.bridge_loop_publications p
    on p.loop_title_id::text = l.id::text
   and p.bridge_title_id = l.bridge_title_id
  join public.bridge_titles t on t.id = p.bridge_title_id
  where upper(p.authorization_status) = 'AUTHORIZED'
    and p.approved_at is not null
    and p.revoked_at is null
    and p.window_start is not null and p.window_start <= now()
    and p.window_end is not null and p.window_end > now()
    and upper(l.status) = 'APPROVED'
    and coalesce((to_jsonb(l)->>'listed')::boolean, (to_jsonb(l)->>'is_listed')::boolean, false)
    and coalesce((to_jsonb(l)->>'published')::boolean, (to_jsonb(l)->>'is_published')::boolean, false)
    and t.merged_into_title_id is null
    and t.archived_at is null
    and t.status in ('LIVE_FOR_BUYERS', 'IN_NEGOTIATION', 'LICENSED', 'DELIVERED')
    and coalesce(to_jsonb(t)->>'record_classification', 'PRODUCTION') = 'PRODUCTION'
    and exists (
      select 1
      from public.bridge_rights_grants rg
      join public.bridge_legal_cases lc
        on lc.title_id = rg.title_id
       and lc.evidence->0->>'grantId' = rg.id::text
       and lc.status = 'APPROVED'
      where rg.title_id = t.id
        and rg.status = 'VALID'
        and rg.window_start is not null and rg.window_start <= now()
        and rg.window_end is not null and rg.window_end > now()
        and jsonb_typeof(rg.territories) = 'array'
        and jsonb_array_length(rg.territories) > 0
        and jsonb_typeof(rg.languages) = 'array'
        and exists (
          select 1 from jsonb_array_elements_text(rg.languages) grant_language
          where upper(grant_language) in (
            upper(coalesce(nullif(to_jsonb(l)->>'language', ''), t.language)),
            'ALL', 'MULTILINGUAL'
          )
        )
        and jsonb_typeof(rg.media) = 'array'
        and exists (
          select 1 from jsonb_array_elements_text(rg.media) media_scope
          where upper(media_scope) like '%OTT%'
             or upper(media_scope) like '%STREAM%'
             or upper(media_scope) like '%DIGITAL%'
             or upper(media_scope) in ('SVOD', 'TVOD', 'AVOD', 'ONLINE')
        )
        and p.territories is not null and cardinality(p.territories) > 0
        and (
          rg.territories @> '["WORLDWIDE"]'::jsonb
          or rg.territories @> '["GLOBAL"]'::jsonb
          or exists (
            select 1 from unnest(p.territories) publication_territory
            join jsonb_array_elements_text(rg.territories) grant_territory
              on upper(publication_territory) = upper(grant_territory)
          )
        )
        and p.languages is not null and cardinality(p.languages) > 0
        and exists (
          select 1 from unnest(p.languages) publication_language
          where upper(publication_language) in (
            upper(coalesce(nullif(to_jsonb(l)->>'language', ''), t.language)),
            'ALL', 'MULTILINGUAL'
          )
        )
        and p.exploitation_models is not null and cardinality(p.exploitation_models) > 0
        and exists (
          select 1
          from public.bridge_qc_cases q
          where q.title_id = t.id
            and q.status = 'PASSED'
            and q.reviewer_findings->0->>'masterKey' = t.master_key
            and q.reviewer_findings->0->>'posterKey' = t.poster_key
            and exists (
              select 1
              from public.bridge_destination_packages dp
              where dp.title_id = t.id
                and dp.destination = 'CRAYONS_LOOP'
                and dp.readiness_state in ('READY', 'AUTHORIZED', 'DELIVERED')
                and dp.rights_grant_id = rg.id
                and dp.qc_case_id = q.id
                and dp.legal_case_id = lc.id
            )
        )
    )
  order by featured desc, title asc
  limit 100
`;

export const Route = createFileRoute("/api/loop/catalog")({
  server: {
    handlers: {
      GET: async () => {
        try {
          const sql = await getSql();
          const titles = await sql.query(PUBLIC_LOOP_CATALOG_SQL);
          return Response.json(
            {
              success: true,
              source: "crayons-bridge",
              count: titles.length,
              titles,
            },
            {
              headers: {
                "Cache-Control": "no-store, max-age=0",
                "X-Content-Type-Options": "nosniff",
              },
            },
          );
        } catch (error) {
          console.error("[bridge-loop-catalog] read failed", {
            name: error instanceof Error ? error.name : "UnknownError",
          });
          return Response.json(
            { success: false, code: "BRIDGE_CATALOG_UNAVAILABLE" },
            {
              status: 503,
              headers: { "Cache-Control": "no-store, max-age=0" },
            },
          );
        }
      },
    },
  },
});
