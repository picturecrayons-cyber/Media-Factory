
create or replace function public.public_loop_catalog()
returns table(
  id text, bridge_title_id text, slug text, title text, synopsis text, description text,
  content_type text, language text, year integer, duration_minutes integer,
  maturity_rating text, director text, is_original boolean, original_badge text,
  status text, listed boolean, published boolean, featured boolean, access_tier text,
  tvod_rental_price numeric, poster_available boolean, backdrop_available boolean,
  trailer_available boolean
)
language sql
stable
set search_path = ''
as $function$
with eligible_loop_titles as (
  select distinct on (l.id)
    l.id as loop_id,
    l.bridge_title_id,
    l.slug,
    l.title,
    l.synopsis,
    l.j as title_json,
    l.language,
    l.status,
    l.listed,
    l.published,
    l.access_tier,
    l.created_at
  from (
    select base.*, to_jsonb(base) as j
    from public.loop_titles base
  ) l
  join public.bridge_loop_publications p
    on p.loop_title_id = l.id
   and p.bridge_title_id = l.bridge_title_id
  join public.bridge_rights_grants g
    on g.id = p.rights_grant_id
   and g.title_id = p.bridge_title_id
   and g.status = 'VALID'
  join public.bridge_title_licenses tl
    on tl.id = p.title_license_id
   and tl.title_id = p.bridge_title_id
   and tl.rights_grant_id = g.id
   and tl.status in ('APPROVED','AUTHORIZED')
   and tl.owner_accepted_at is not null
   and tl.approved_at is not null
   and tl.approved_by is not null
   and tl.agreement_document_id is not null
   and tl.approved_rights_model is not null
   and tl.approved_term_type is not null
   and tl.approved_third_party_distribution_policy is not null
  join public.bridge_title_license_destinations ld
    on ld.license_id = tl.id
   and ld.title_id = tl.title_id
   and ld.destination = 'CRAYONS_LOOP'
   and ld.status = 'AUTHORIZED'
   and ld.authorized_at is not null
   and ld.revoked_at is null
  join public.bridge_destination_packages dp
    on dp.title_id = p.bridge_title_id
   and dp.destination = 'CRAYONS_LOOP'
   and dp.rights_grant_id = g.id
   and dp.readiness_state in ('AUTHORIZED','DELIVERED')
   and dp.authorized_by is not null
   and dp.authorized_at is not null
  join public.bridge_qc_cases q
    on q.id = dp.qc_case_id
   and q.title_id = p.bridge_title_id
   and q.status = 'PASSED'
  join public.bridge_legal_cases lc
    on lc.id = dp.legal_case_id
   and lc.title_id = p.bridge_title_id
   and lc.status = 'APPROVED'
  join public.bridge_creator_documents ad
    on ad.id = tl.agreement_document_id
   and ad.status = 'VERIFIED'
   and ad.revoked_at is null
  where lower(p.authorization_status) = 'authorized'
    and p.approved_at is not null
    and p.revoked_at is null
    and p.window_start is not null
    and p.window_start <= now()
    and (
      (tl.approved_term_type = 'PERPETUAL'
        and tl.expires_at is null
        and g.window_end is null
        and p.window_end is null)
      or
      (tl.approved_term_type = 'FIXED_TERM'
        and tl.expires_at is not null
        and g.window_end is not null
        and p.window_end is not null
        and p.window_end > now()
        and tl.expires_at > now()
        and g.window_end > now())
    )
    and p.territories @> array['WORLDWIDE']::text[]
    and p.languages @> array[l.language]::text[]
    and p.exploitation_models @> array[l.access_tier]::text[]
    and lower(l.status) in ('approved','published')
    and l.listed is true
    and l.published is true
    and exists (
      select 1
      from public.bridge_legal_evidence_reviews er
      where er.title_id = p.bridge_title_id
        and er.source_kind = 'creator_document'
        and er.document_id = tl.agreement_document_id
        and er.decision = 'ACCEPTED_AS_EVIDENCE'
    )
    and exists (
      select 1
      from public.bridge_title_document_links dl
      join public.bridge_legal_evidence_reviews er
        on er.title_id = dl.title_id
       and er.document_id = dl.document_id
      where dl.title_id = p.bridge_title_id
        and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
        and er.source_kind = 'creator_document'
        and er.decision = 'ACCEPTED_AS_EVIDENCE'
    )
    and exists (
      select 1
      from public.bridge_title_gate_certifications tg
      where tg.title_id = p.bridge_title_id
        and tg.ott_preparation_status = 'READY'
        and tg.packaging_status = 'COMPLETE'
        and tg.curation_status = 'APPROVED'
        and tg.delivery_status = 'READY'
    )
  order by l.id, l.created_at desc, p.approved_at desc, dp.authorized_at desc, dp.id desc
)
select
  e.loop_id::text,
  e.bridge_title_id,
  e.slug,
  e.title,
  e.synopsis,
  coalesce(e.title_json->>'description', e.title_json->>'long_synopsis'),
  coalesce(e.title_json->>'content_type','Film'),
  e.language,
  coalesce(nullif(e.title_json->>'year','')::integer, nullif(e.title_json->>'release_year','')::integer),
  coalesce(nullif(e.title_json->>'duration_minutes','')::integer, nullif(e.title_json->>'runtime_minutes','')::integer),
  coalesce(e.title_json->>'maturity_rating', e.title_json->>'age_rating'),
  null::text,
  false,
  null::text,
  lower(e.status),
  e.listed,
  e.published,
  coalesce(nullif(e.title_json->>'featured','')::boolean,false),
  e.access_tier,
  nullif(e.title_json->>'tvod_rental_price','')::numeric,
  nullif(coalesce(e.title_json->>'poster_path',e.title_json->>'poster_url'),'') is not null,
  nullif(coalesce(e.title_json->>'backdrop_path',e.title_json->>'backdrop_url'),'') is not null,
  nullif(coalesce(e.title_json->>'trailer_path',e.title_json->>'trailer_url'),'') is not null
from eligible_loop_titles e
order by e.created_at desc;
$function$;
