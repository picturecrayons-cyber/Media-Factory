import { createServerFn } from "@tanstack/react-start";
import { getSql } from "@/lib/db";

/**
 * Public professional-discovery catalogue.
 * The database publication predicate and independent QC, legal, rights and
 * delivery checks are deliberately enforced server-side. Never return asset
 * keys, owner identifiers, internal workflow notes or unapproved titles.
 */
export const listPublicBridgeFilms = createServerFn({ method: "GET" }).handler(async () => {
  const sql = await getSql();
  return sql<{
    id: string;
    slug: string;
    name: string;
    synopsis: string;
    language: string;
    year: number | null;
    runtime_minutes: number | null;
    content_type: string;
    country_of_origin: string | null;
  }>`
    select distinct
      t.id, t.slug, t.name, t.synopsis, t.language, t.year,
      t.runtime_minutes, t.content_type, t.country_of_origin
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
          and rg.languages @> jsonb_build_array(t.language)
          and rg.media ? 'OTT'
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
