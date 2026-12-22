-- Bridge-owned HLS package registry and canonical Loop catalogue readiness gate.
-- A publication is not streamable until every registered HLS object has independently
-- recorded Primary and Recovery verification. No existing title/publication/licence rows
-- are changed by this migration.

create table if not exists public.bridge_hls_packages (
  id uuid primary key default gen_random_uuid(),
  title_id uuid not null references public.bridge_titles(id) on delete restrict,
  package_version integer not null check (package_version > 0),
  status text not null default 'PROCESSING'
    check (status in ('PROCESSING','READY','FAILED','REVOKED')),
  resource_count integer not null default 0 check (resource_count >= 0),
  created_at timestamptz not null default now(),
  unique (title_id, package_version),
  unique (id, title_id)
);

create table if not exists public.bridge_hls_package_resources (
  id uuid primary key default gen_random_uuid(),
  package_id uuid not null,
  title_id uuid not null references public.bridge_titles(id) on delete restrict,
  resource_id text not null check (resource_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  resource_kind text not null,
  relative_path text not null check (length(btrim(relative_path)) > 0),
  is_entrypoint boolean not null default false,
  content_type text not null check (length(btrim(content_type)) > 0),
  byte_size bigint not null check (byte_size > 0),
  sha256 text not null check (sha256 ~ '^[a-fA-F0-9]{64}$'),
  primary_bucket text not null check (length(btrim(primary_bucket)) > 0),
  primary_object_key text not null check (length(btrim(primary_object_key)) > 0),
  primary_verified_at timestamptz,
  recovery_bucket text not null check (length(btrim(recovery_bucket)) > 0),
  recovery_object_key text not null check (length(btrim(recovery_object_key)) > 0),
  recovery_verified_at timestamptz,
  status text not null default 'PENDING'
    check (status in ('PENDING','VERIFIED','FAILED','REVOKED')),
  created_at timestamptz not null default now(),
  constraint bridge_hls_resource_package_title_fk
    foreign key (package_id, title_id)
    references public.bridge_hls_packages(id, title_id) on delete restrict,
  unique (package_id, resource_id),
  unique (package_id, relative_path)
);

create index if not exists bridge_hls_packages_title_ready_idx
  on public.bridge_hls_packages(title_id, status, package_version desc);
create index if not exists bridge_hls_resources_package_status_idx
  on public.bridge_hls_package_resources(package_id, title_id, status);

alter table public.bridge_hls_packages enable row level security;
alter table public.bridge_hls_package_resources enable row level security;
revoke all on public.bridge_hls_packages from public, anon, authenticated;
revoke all on public.bridge_hls_package_resources from public, anon, authenticated;
grant select, insert, update on public.bridge_hls_packages to service_role;
grant select, insert, update on public.bridge_hls_package_resources to service_role;

-- Replace the existing canonical Bridge authorization projection with the same
-- authorization checks plus complete HLS registry readiness. It remains server-only.
create or replace function public.public_loop_catalog()
returns table(
  id text, bridge_title_id text, slug text, title text, synopsis text, description text,
  content_type text, language text, year integer, duration_minutes integer,
  maturity_rating text, director text, is_original boolean, original_badge text,
  status text, listed boolean, published boolean, featured boolean, access_tier text,
  tvod_rental_price numeric, poster_available boolean, backdrop_available boolean,
  trailer_available boolean
)
language sql stable security invoker set search_path to '' as $function$
select l.id::text,l.bridge_title_id,l.slug,l.title,l.synopsis,
       coalesce(l.j->>'description',l.j->>'long_synopsis'),
       coalesce(l.j->>'content_type','Film'),l.language,
       coalesce(nullif(l.j->>'year','')::integer,nullif(l.j->>'release_year','')::integer),
       coalesce(nullif(l.j->>'duration_minutes','')::integer,nullif(l.j->>'runtime_minutes','')::integer),
       coalesce(l.j->>'maturity_rating',l.j->>'age_rating'),
       null::text,false,null::text,lower(l.status),l.listed,l.published,
       coalesce(nullif(l.j->>'featured','')::boolean,false),l.access_tier,
       nullif(l.j->>'tvod_rental_price','')::numeric,
       nullif(coalesce(l.j->>'poster_path',l.j->>'poster_url'),'') is not null,
       nullif(coalesce(l.j->>'backdrop_path',l.j->>'backdrop_url'),'') is not null,
       nullif(coalesce(l.j->>'trailer_path',l.j->>'trailer_url'),'') is not null
from (select base.*,to_jsonb(base) as j from public.loop_titles base) l
join public.bridge_loop_publications p on p.loop_title_id=l.id and p.bridge_title_id=l.bridge_title_id
join public.bridge_rights_grants g on g.id=p.rights_grant_id and g.title_id=p.bridge_title_id and g.status='VALID'
join public.bridge_title_licenses tl on tl.id=p.title_license_id and tl.title_id=p.bridge_title_id and tl.rights_grant_id=g.id and tl.status in ('APPROVED','AUTHORIZED')
 and tl.owner_accepted_at is not null and tl.approved_at is not null and tl.approved_by is not null and tl.agreement_document_id is not null
 and tl.approved_rights_model is not null and tl.approved_term_type is not null and tl.approved_third_party_distribution_policy is not null
join public.bridge_title_license_destinations ld on ld.license_id=tl.id and ld.title_id=tl.title_id and ld.destination='CRAYONS_LOOP' and ld.status='AUTHORIZED' and ld.authorized_at is not null and ld.revoked_at is null
join public.bridge_destination_packages dp on dp.title_id=p.bridge_title_id and dp.destination='CRAYONS_LOOP' and dp.rights_grant_id=g.id and dp.readiness_state in ('AUTHORIZED','DELIVERED') and dp.authorized_by is not null and dp.authorized_at is not null
join public.bridge_qc_cases q on q.id=dp.qc_case_id and q.title_id=p.bridge_title_id and q.status='PASSED'
join public.bridge_legal_cases lc on lc.id=dp.legal_case_id and lc.title_id=p.bridge_title_id and lc.status='APPROVED'
join public.bridge_creator_documents ad on ad.id=tl.agreement_document_id and ad.status='VERIFIED' and ad.revoked_at is null
where lower(p.authorization_status)='authorized' and p.approved_at is not null and p.revoked_at is null and p.window_start is not null and p.window_start<=now()
 and ((tl.approved_term_type='PERPETUAL' and tl.expires_at is null and g.window_end is null and p.window_end is null)
  or (tl.approved_term_type='FIXED_TERM' and tl.expires_at is not null and g.window_end is not null and p.window_end is not null and p.window_end>now() and tl.expires_at>now() and g.window_end>now()))
 and p.territories @> array['WORLDWIDE']::text[] and p.languages @> array[l.language]::text[]
 and p.exploitation_models @> array[l.access_tier]::text[]
 and lower(l.status) in ('approved','published') and l.listed is true and l.published is true
 and exists (select 1 from public.bridge_legal_evidence_reviews er where er.title_id=p.bridge_title_id and er.source_kind='creator_document' and er.document_id=tl.agreement_document_id and er.decision='ACCEPTED_AS_EVIDENCE')
 and exists (select 1 from public.bridge_title_document_links dl join public.bridge_legal_evidence_reviews er on er.title_id=dl.title_id and er.document_id=dl.document_id where dl.title_id=p.bridge_title_id and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE') and er.source_kind='creator_document' and er.decision='ACCEPTED_AS_EVIDENCE')
 and exists (select 1 from public.bridge_title_gate_certifications tg where tg.title_id=p.bridge_title_id and tg.ott_preparation_status='READY' and tg.packaging_status='COMPLETE' and tg.curation_status='APPROVED' and tg.delivery_status='READY')
 and exists (
   select 1
   from public.bridge_hls_packages hp
   where hp.title_id=p.bridge_title_id and hp.status='READY' and hp.resource_count > 0
     and (select count(*) from public.bridge_hls_package_resources hr
          where hr.package_id=hp.id and hr.title_id=hp.title_id
            and hr.status='VERIFIED'
            and hr.primary_verified_at is not null and hr.recovery_verified_at is not null
            and hr.primary_bucket <> hr.recovery_bucket
            and hr.primary_object_key <> '' and hr.recovery_object_key <> ''
            and hr.byte_size > 0 and hr.sha256 ~ '^[a-fA-F0-9]{64}$'
            and hr.resource_id ~ '^[A-Za-z0-9_-]{1,128}$'
            and hr.relative_path <> '' and hr.content_type <> '') = hp.resource_count
     and (select count(*) from public.bridge_hls_package_resources he
          where he.package_id=hp.id and he.title_id=hp.title_id
            and he.status='VERIFIED' and he.is_entrypoint is true) = 1
 )
order by l.created_at desc;
$function$;

revoke all on function public.public_loop_catalog() from public;
revoke all on function public.public_loop_catalog() from anon, authenticated;
grant execute on function public.public_loop_catalog() to service_role;
