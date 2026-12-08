-- Bridge-authoritative rights, destination authorization and OCI provenance.
-- Additive and fail-closed: existing grants/publications are not approved or backfilled.

-- Production already has the verified creator-document vault table. The
-- local replay runner recreates its empty schema as a pre-ledger baseline.
-- Evidence review records are new, append-only and server-only.
create table if not exists public.bridge_legal_evidence_reviews (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  source_kind text not null
    check (source_kind in ('creator_document','production_asset')),
  document_id text not null,
  decision text not null
    check (decision in ('ACCEPTED_AS_EVIDENCE','REQUEST_CHANGES','REJECTED_AS_EVIDENCE')),
  reason text not null
    check (length(trim(reason)) >= 8 and length(trim(reason)) <= 2000),
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists bridge_legal_evidence_reviews_title_document_idx
  on public.bridge_legal_evidence_reviews(title_id,source_kind,document_id,reviewed_at desc);
alter table public.bridge_legal_evidence_reviews enable row level security;
revoke all on table public.bridge_legal_evidence_reviews from public,anon,authenticated;
grant select,insert on table public.bridge_legal_evidence_reviews to service_role;

create or replace function public.bridge_enforce_legal_evidence_review_independence()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  reviewer_role text;
  document_owner text;
  document_creator text;
  document_uploader text;
begin
  select internal_role into reviewer_role
  from public.bridge_profiles
  where user_id = new.reviewer_user_id;
  if reviewer_role is null or reviewer_role not in ('legal_reviewer','super_admin') then
    raise exception 'A verified Legal Reviewer or Super Admin is required for evidence acceptance';
  end if;

  if new.source_kind = 'creator_document' then
    select owner_user_id,created_by into document_owner,document_creator
    from public.bridge_creator_documents
    where id = new.document_id and status = 'VERIFIED' and revoked_at is null;
    if document_owner is null or not exists (
      select 1 from public.bridge_title_document_links
      where title_id = new.title_id and document_id = new.document_id
    ) then
      raise exception 'Verified creator document must be linked to the reviewed title';
    end if;
    if new.reviewer_user_id in (document_owner,document_creator) then
      raise exception 'Evidence submitter or owner cannot independently review their own document';
    end if;
  elsif new.source_kind = 'production_asset' then
    select uploaded_by::text into document_uploader
    from public.bridge_production_assets
    where id::text = new.document_id and title_id = new.title_id;
    if document_uploader is null then
      raise exception 'Production evidence asset must belong to the reviewed title';
    end if;
    if new.reviewer_user_id = document_uploader then
      raise exception 'Evidence uploader cannot independently review their own asset';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_legal_evidence_review_independence on public.bridge_legal_evidence_reviews;
create trigger bridge_legal_evidence_review_independence
before insert on public.bridge_legal_evidence_reviews
for each row execute function public.bridge_enforce_legal_evidence_review_independence();

create or replace function public.bridge_legal_evidence_reviews_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  raise exception 'Legal evidence review records are append-only';
end;
$function$;
drop trigger if exists bridge_legal_evidence_reviews_immutable on public.bridge_legal_evidence_reviews;
create trigger bridge_legal_evidence_reviews_immutable
before update or delete on public.bridge_legal_evidence_reviews
for each row execute function public.bridge_legal_evidence_reviews_append_only();

revoke all on function public.bridge_enforce_legal_evidence_review_independence() from public,anon,authenticated;
grant execute on function public.bridge_enforce_legal_evidence_review_independence() to service_role;
revoke all on function public.bridge_legal_evidence_reviews_append_only() from public,anon,authenticated;
grant execute on function public.bridge_legal_evidence_reviews_append_only() to service_role;

alter table public.bridge_title_licenses
  alter column term_years drop not null,
  alter column agreement_version drop default;

alter table public.bridge_title_licenses
  add column if not exists requested_rights_model text,
  add column if not exists approved_rights_model text,
  add column if not exists requested_term_type text,
  add column if not exists approved_term_type text,
  add column if not exists agreement_document_id text,
  add column if not exists rights_owner_share_percent numeric,
  add column if not exists distributor_share_percent numeric,
  add column if not exists requested_third_party_distribution_policy text,
  add column if not exists approved_third_party_distribution_policy text;

alter table public.bridge_title_licenses
  drop constraint if exists bridge_title_licenses_exclusivity_check,
  drop constraint if exists bridge_title_licenses_revenue_share_percent_check,
  drop constraint if exists bridge_title_licenses_scope_check,
  drop constraint if exists bridge_title_licenses_term_years_check;

alter table public.bridge_title_licenses
  add constraint bridge_title_licenses_exclusivity_check
    check (exclusivity in ('NON_EXCLUSIVE','EXCLUSIVE')),
  add constraint bridge_title_licenses_revenue_share_percent_check
    check (revenue_share_percent >= 0 and revenue_share_percent <= 100),
  add constraint bridge_title_licenses_scope_check
    check (scope in ('DIGITAL_DISTRIBUTION','LIFETIME_DIGITAL_EXCLUSIVE')),
  add constraint bridge_title_licenses_term_years_check
    check (
      (coalesce(approved_term_type, requested_term_type, 'FIXED_TERM') = 'PERPETUAL' and term_years is null)
      or
      (coalesce(approved_term_type, requested_term_type, 'FIXED_TERM') = 'FIXED_TERM' and term_years > 0)
    ),
  add constraint bridge_title_licenses_requested_model_check
    check (requested_rights_model is null or requested_rights_model in ('DIGITAL_NON_EXCLUSIVE','DIGITAL_EXCLUSIVE','LIFETIME_DIGITAL_EXCLUSIVE')),
  add constraint bridge_title_licenses_approved_model_check
    check (approved_rights_model is null or approved_rights_model in ('DIGITAL_NON_EXCLUSIVE','DIGITAL_EXCLUSIVE','LIFETIME_DIGITAL_EXCLUSIVE')),
  add constraint bridge_title_licenses_requested_term_check
    check (requested_term_type is null or requested_term_type in ('FIXED_TERM','PERPETUAL')),
  add constraint bridge_title_licenses_approved_term_check
    check (approved_term_type is null or approved_term_type in ('FIXED_TERM','PERPETUAL')),
  add constraint bridge_title_licenses_share_pair_check
    check (
      (rights_owner_share_percent is null and distributor_share_percent is null)
      or
      (rights_owner_share_percent between 0 and 100
       and distributor_share_percent between 0 and 100
       and rights_owner_share_percent + distributor_share_percent = 100)
    ),
  add constraint bridge_title_licenses_requested_distribution_policy_check
    check (requested_third_party_distribution_policy is null or requested_third_party_distribution_policy in ('BRIDGE_APPROVAL_REQUIRED','PROHIBITED')),
  add constraint bridge_title_licenses_approved_distribution_policy_check
    check (approved_third_party_distribution_policy is null or approved_third_party_distribution_policy in ('BRIDGE_APPROVAL_REQUIRED','PROHIBITED'));

do $$
begin
  if not exists (select 1 from pg_constraint where conname='bridge_title_licenses_agreement_document_id_fkey') then
    alter table public.bridge_title_licenses
      add constraint bridge_title_licenses_agreement_document_id_fkey
      foreign key (agreement_document_id) references public.bridge_creator_documents(id) on delete restrict;
  end if;
end $$;

-- A perpetual digital-exclusive licence must be explicitly approved, signed and owner-accepted.
alter table public.bridge_title_licenses
  add constraint bridge_title_licenses_perpetual_exclusive_approval_check
  check (
    status not in ('APPROVED','AUTHORIZED')
    or (
      approved_rights_model is not null
      and approved_term_type is not null
      and approved_third_party_distribution_policy is not null
      and agreement_document_id is not null
      and owner_accepted_at is not null
      and approved_at is not null
      and approved_by is not null
      and (
        approved_rights_model <> 'LIFETIME_DIGITAL_EXCLUSIVE'
        or (
          approved_term_type = 'PERPETUAL'
          and term_years is null
          and expires_at is null
          and exclusivity = 'EXCLUSIVE'
          and scope = 'LIFETIME_DIGITAL_EXCLUSIVE'
        )
      )
    )
  ) not valid;

alter table public.bridge_loop_publications
  add column if not exists rights_grant_id uuid,
  add column if not exists title_license_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='bridge_loop_publications_rights_grant_id_fkey') then
    alter table public.bridge_loop_publications
      add constraint bridge_loop_publications_rights_grant_id_fkey
      foreign key (rights_grant_id) references public.bridge_rights_grants(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_loop_publications_title_license_id_fkey') then
    alter table public.bridge_loop_publications
      add constraint bridge_loop_publications_title_license_id_fkey
      foreign key (title_license_id) references public.bridge_title_licenses(id) on delete restrict;
  end if;
end $$;

create index if not exists bridge_loop_publications_rights_grant_idx
  on public.bridge_loop_publications(rights_grant_id);
create index if not exists bridge_loop_publications_title_license_idx
  on public.bridge_loop_publications(title_license_id);

-- OCI provenance is mirrored only after a PRIMARY DIT object is marked VERIFIED
-- and its exact size and SHA-256 match the immutable ingest manifest.
alter table public.bridge_assets
  add column if not exists storage_object_id uuid,
  add column if not exists storage_provider text,
  add column if not exists storage_bucket text,
  add column if not exists verified_object_key text,
  add column if not exists storage_verified_at timestamptz,
  add column if not exists checksum_sha256 text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='bridge_assets_storage_object_id_fkey') then
    alter table public.bridge_assets
      add constraint bridge_assets_storage_object_id_fkey
      foreign key (storage_object_id) references public.bridge_dit_storage_objects(id) on delete set null;
  end if;
end $$;

alter table public.bridge_assets
  add constraint bridge_assets_oci_provenance_check
  check (
    (storage_object_id is null and storage_provider is null and storage_bucket is null
      and verified_object_key is null and storage_verified_at is null and checksum_sha256 is null)
    or
    (storage_object_id is not null and storage_provider = 'OCI'
      and length(trim(storage_bucket)) > 0 and length(trim(verified_object_key)) > 0
      and storage_verified_at is not null and checksum_sha256 ~ '^[a-f0-9]{64}$')
  ) not valid;

create unique index if not exists bridge_assets_storage_object_id_uidx
  on public.bridge_assets(storage_object_id) where storage_object_id is not null;

create or replace function public.bridge_sync_asset_oci_provenance()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  v_title_id text;
  v_file_bytes bigint;
  v_file_sha text;
begin
  if tg_op = 'DELETE' then
    update public.bridge_assets
       set storage_object_id=null, storage_provider=null, storage_bucket=null,
           verified_object_key=null, storage_verified_at=null, checksum_sha256=null
     where storage_object_id=old.id or (storage_bucket=old.bucket_name and verified_object_key=old.object_key);
    return old;
  end if;

  if new.status <> 'VERIFIED' or new.copy_type <> 'PRIMARY'
     or new.verified_at is null or new.etag is null then
    update public.bridge_assets
       set storage_object_id=null, storage_provider=null, storage_bucket=null,
           verified_object_key=null, storage_verified_at=null, checksum_sha256=null
     where storage_object_id=new.id or (storage_bucket=new.bucket_name and verified_object_key=new.object_key);
    return new;
  end if;

  select s.title_id, f.byte_size, f.sha256
    into v_title_id, v_file_bytes, v_file_sha
    from public.bridge_dit_ingest_sessions s
    join public.bridge_dit_ingest_files f
      on f.session_id=new.session_id and f.relative_path=new.relative_path
   where s.id=new.session_id;

  -- Never infer provenance from bridge_assets.s3_key alone.
  if v_title_id is null or v_file_bytes is distinct from new.byte_size
     or lower(v_file_sha) is distinct from lower(new.sha256) then
    update public.bridge_assets
       set storage_object_id=null, storage_provider=null, storage_bucket=null,
           verified_object_key=null, storage_verified_at=null, checksum_sha256=null
     where storage_object_id=new.id or (storage_bucket=new.bucket_name and verified_object_key=new.object_key);
    return new;
  end if;

  update public.bridge_assets
     set storage_object_id=null, storage_provider=null, storage_bucket=null,
         verified_object_key=null, storage_verified_at=null, checksum_sha256=null
   where title_id=v_title_id and s3_key=new.object_key;

  update public.bridge_assets
     set storage_object_id=new.id, storage_provider='OCI', storage_bucket=new.bucket_name,
         verified_object_key=new.object_key, storage_verified_at=new.verified_at,
         checksum_sha256=lower(new.sha256), byte_size=new.byte_size
   where title_id=v_title_id and s3_key=new.object_key
     and (byte_size is null or byte_size=new.byte_size);

  return new;
end;
$$;

drop trigger if exists bridge_sync_asset_oci_provenance on public.bridge_dit_storage_objects;
create trigger bridge_sync_asset_oci_provenance
after insert or update or delete on public.bridge_dit_storage_objects
for each row execute function public.bridge_sync_asset_oci_provenance();

-- A destination package is not a permission by itself. Bridge must have an
-- approved, owner-accepted licence, a matching VALID grant, an explicit
-- destination authorization, passed QC, approved Legal review and accepted
-- agreement/ownership evidence before a package can become AUTHORIZED/DELIVERED.
create or replace function public.bridge_enforce_destination_package_authorization()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  v_license_id uuid;
begin
  if new.readiness_state not in ('AUTHORIZED','DELIVERED') then
    return new;
  end if;

  if new.rights_grant_id is null or new.qc_case_id is null or new.legal_case_id is null
     or new.authorized_by is null or new.authorized_at is null then
    raise exception 'Bridge destination authorization requires grant, QC, Legal and authorized actor evidence';
  end if;

  select l.id into v_license_id
    from public.bridge_title_license_destinations d
    join public.bridge_title_licenses l on l.id=d.license_id
   where d.title_id=new.title_id and d.destination=new.destination
     and d.status='AUTHORIZED' and d.authorized_at is not null and d.revoked_at is null
     and l.title_id=new.title_id and l.rights_grant_id=new.rights_grant_id
     and l.status in ('APPROVED','AUTHORIZED')
     and l.owner_accepted_at is not null and l.approved_at is not null and l.approved_by is not null
     and l.agreement_document_id is not null and l.approved_rights_model is not null
     and l.approved_term_type is not null and l.approved_third_party_distribution_policy is not null
   limit 1;
  if v_license_id is null then
    raise exception 'No active Bridge licence and explicit destination authorization covers this package';
  end if;

  if not exists (
    select 1 from public.bridge_rights_grants g
     where g.id=new.rights_grant_id and g.title_id=new.title_id and g.status='VALID'
  ) then
    raise exception 'Destination package requires a VALID title-specific rights grant';
  end if;

  if not exists (
    select 1 from public.bridge_qc_cases q
     where q.id=new.qc_case_id and q.title_id=new.title_id and q.status='PASSED'
  ) then
    raise exception 'Destination package requires a PASSED title-specific QC case';
  end if;

  if not exists (
    select 1 from public.bridge_legal_cases c
     where c.id=new.legal_case_id and c.title_id=new.title_id and c.status='APPROVED'
  ) then
    raise exception 'Destination package requires an APPROVED title-specific Legal case';
  end if;

  if not exists (
    select 1 from public.bridge_legal_evidence_reviews r
     where r.title_id=new.title_id and r.source_kind='creator_document'
       and r.document_id=(select l.agreement_document_id from public.bridge_title_licenses l where l.id=v_license_id)
       and r.decision='ACCEPTED_AS_EVIDENCE'
  ) then
    raise exception 'Signed agreement must be accepted by an independent Legal evidence review';
  end if;

  if not exists (
    select 1
      from public.bridge_title_document_links dl
      join public.bridge_legal_evidence_reviews r
        on r.title_id=dl.title_id and r.document_id=dl.document_id
     where dl.title_id=new.title_id
       and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
       and r.source_kind='creator_document'
       and r.decision='ACCEPTED_AS_EVIDENCE'
  ) then
    raise exception 'Title-specific ownership chain must be accepted by Legal review';
  end if;

  return new;
end;
$$;

drop trigger if exists bridge_enforce_destination_package_authorization on public.bridge_destination_packages;
create trigger bridge_enforce_destination_package_authorization
before insert or update of title_id,destination,rights_grant_id,qc_case_id,legal_case_id,readiness_state,authorized_by,authorized_at
on public.bridge_destination_packages
for each row execute function public.bridge_enforce_destination_package_authorization();

-- Public Loop catalogue is a projection of Bridge authorization, never a CMS flag.
create or replace function public.public_loop_catalog()
returns table(id text,bridge_title_id text,slug text,title text,synopsis text,description text,content_type text,language text,year integer,duration_minutes integer,maturity_rating text,director text,is_original boolean,original_badge text,status text,listed boolean,published boolean,featured boolean,access_tier text,tvod_rental_price numeric,poster_available boolean,backdrop_available boolean,trailer_available boolean)
language sql stable set search_path to '' as $function$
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
order by l.created_at desc;
$function$;
