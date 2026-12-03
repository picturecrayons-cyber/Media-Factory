import { createServerFn } from "@tanstack/react-start";
import { getSql } from "@/lib/db";

export type PublicBridgeFilm = {
  id: string;
  slug: string;
  name: string;
  synopsis: string;
  language: string;
  year: number | null;
  runtime_minutes: number | null;
  content_type: string;
  country_of_origin: string | null;
  genres: string[];
};

/**
 * Public professional-discovery catalogue.
 * Visibility is derived from Bridge's existing buyer publication authority,
 * current legal approval, active rights scope, current-asset QC and delivery gates.
 * Never return asset keys, owner identifiers or internal workflow notes.
 */
export const listPublicBridgeFilms = createServerFn({ method: "GET" }).handler(async () => {
  const sql = await getSql();
  return sql<PublicBridgeFilm>`
    select distinct
      t.id, t.slug, t.name, t.synopsis, t.language, t.year,
      t.runtime_minutes, t.content_type, t.country_of_origin,
      case when jsonb_typeof(t.genres) = 'array' then
        (select coalesce(jsonb_agg(value), '[]'::jsonb) from jsonb_array_elements_text(t.genres) as value)
      else '[]'::jsonb end as genres
    from bridge_titles t
    where t.status in ('LIVE_FOR_BUYERS', 'IN_NEGOTIATION', 'LICENSED', 'DELIVERED')
      and to_jsonb(t)->>'merged_into_title_id' is null
      and public.bridge_title_buyer_visibility(t.id) is true
      and exists (
        select 1
        from bridge_qc_cases q
        where q.title_id = t.id
          and q.status = 'PASSED'
          and q.reviewer_findings->0->>'masterKey' = t.master_key
          and q.reviewer_findings->0->>'posterKey' = t.poster_key
      )
      and exists (
        select 1
        from bridge_rights_grants rg
        join bridge_legal_cases lc
          on lc.title_id = rg.title_id
         and lc.status = 'APPROVED'
         and lc.evidence->0->>'grantId' = rg.id::text
        where rg.title_id = t.id
          and rg.status = 'VALID'
          and rg.window_start is not null
          and rg.window_end is not null
          and rg.window_start <= now()
          and rg.window_end >= now()
          and jsonb_typeof(rg.territories) = 'array'
          and jsonb_array_length(rg.territories) > 0
          and jsonb_typeof(rg.languages) = 'array'
          and rg.languages @> jsonb_build_array(t.language)
          and jsonb_typeof(rg.media) = 'array'
          and jsonb_array_length(rg.media) > 0
      )
      and exists (
        select 1
        from bridge_title_gate_certifications g
        where g.title_id = t.id
          and g.ott_preparation_status = 'READY'
          and g.packaging_status = 'COMPLETE'
          and g.curation_status = 'APPROVED'
          and g.delivery_status = 'READY'
      )
    order by t.year desc nulls last, t.name asc
    limit 100
  `;
});
