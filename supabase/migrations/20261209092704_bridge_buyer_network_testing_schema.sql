-- Buyer Network schema parity migration.
-- Additive only: prospect research, controlled classification and internal content mapping.
-- This migration never creates buyer access, rights, deals, entitlements or Loop publications.

create schema if not exists bridge_private;

create table if not exists public.bridge_buyer_prospects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_normalized text,
  source_description text not null default '',
  source_categories text[] not null default '{}'::text[],
  source_additional_category_count integer not null default 0,
  source_name text not null default 'Manual research',
  source_reference text,
  official_website text,
  headquarters_country text,
  buyer_type text,
  buyer_class text,
  territories text[] not null default '{}'::text[],
  preferred_languages text[] not null default '{}'::text[],
  licensing_models text[] not null default '{}'::text[],
  public_contact_email text,
  public_contact_url text,
  verification_status text not null default 'UNVERIFIED',
  prospect_status text not null default 'IMPORTED',
  verification_notes text,
  verification_evidence_url text,
  verified_by_user_id text,
  source_verified_at timestamptz,
  is_test_fixture boolean not null default false,
  imported_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.bridge_buyer_prospects
  add column if not exists buyer_class text,
  add column if not exists verification_evidence_url text,
  add column if not exists verified_by_user_id text,
  add column if not exists is_test_fixture boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_prospects_source_additional_category_count_check') then
    alter table public.bridge_buyer_prospects add constraint bridge_buyer_prospects_source_additional_category_count_check check (source_additional_category_count >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_prospects_verification_status_check') then
    alter table public.bridge_buyer_prospects add constraint bridge_buyer_prospects_verification_status_check check (verification_status in ('UNVERIFIED','RESEARCHING','VERIFIED','REJECTED'));
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_prospects_prospect_status_check') then
    alter table public.bridge_buyer_prospects add constraint bridge_buyer_prospects_prospect_status_check check (prospect_status in ('IMPORTED','RESEARCHING','CONTACTED','APPLIED','ACTIVE','INACTIVE','REJECTED'));
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_prospects_verified_evidence_check') then
    alter table public.bridge_buyer_prospects add constraint bridge_buyer_prospects_verified_evidence_check check (verification_status <> 'VERIFIED' or (verification_evidence_url is not null and verified_by_user_id is not null));
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_prospects_verified_by_user_id_fkey') then
    alter table public.bridge_buyer_prospects add constraint bridge_buyer_prospects_verified_by_user_id_fkey foreign key (verified_by_user_id) references public.bridge_profiles(user_id) on delete restrict;
  end if;
end $$;

create index if not exists bridge_buyer_prospects_name_normalized_idx on public.bridge_buyer_prospects(name_normalized);
create index if not exists bridge_buyer_prospects_status_idx on public.bridge_buyer_prospects(verification_status,prospect_status);
create unique index if not exists bridge_buyer_prospects_source_ref_uidx on public.bridge_buyer_prospects(source_name,source_reference) where source_reference is not null;

create table if not exists bridge_private.buyer_type_catalog (
  code text primary key,
  label text not null unique,
  description text not null default '',
  is_active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists bridge_private.buyer_class_catalog (
  code text primary key,
  label text not null unique,
  description text not null default '',
  is_active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists bridge_private.buyer_prospect_type_assignments (
  prospect_id uuid not null references public.bridge_buyer_prospects(id) on delete cascade,
  buyer_type_code text not null references bridge_private.buyer_type_catalog(code) on delete restrict,
  is_primary boolean not null default false,
  classification_status text not null default 'PROPOSED' check (classification_status in ('PROPOSED','VERIFIED','REJECTED')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (prospect_id,buyer_type_code)
);

create table if not exists bridge_private.buyer_prospect_class_assignments (
  prospect_id uuid not null references public.bridge_buyer_prospects(id) on delete cascade,
  buyer_class_code text not null references bridge_private.buyer_class_catalog(code) on delete restrict,
  is_primary boolean not null default false,
  classification_status text not null default 'PROPOSED' check (classification_status in ('PROPOSED','VERIFIED','REJECTED')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (prospect_id,buyer_class_code)
);

create unique index if not exists buyer_prospect_one_primary_type_idx
  on bridge_private.buyer_prospect_type_assignments(prospect_id) where is_primary;
create unique index if not exists buyer_prospect_one_primary_class_idx
  on bridge_private.buyer_prospect_class_assignments(prospect_id) where is_primary;

insert into bridge_private.buyer_type_catalog(code,label,description,sort_order) values
 ('BROADCASTER','Broadcaster','Television broadcaster or broadcast network',10),
 ('OTT_STREAMING_PLATFORM','OTT / Streaming Platform','Subscription or ad-supported streaming platform',20),
 ('DIGITAL_CONTENT_PLATFORM','Digital Content Platform','Digital video or content platform',30),
 ('THEATRICAL_DISTRIBUTOR','Theatrical Film Distributor','Company distributing films to cinemas',40),
 ('CONTENT_AGGREGATOR','Content Aggregator','Aggregator supplying content to multiple platforms',50),
 ('INTERNATIONAL_SALES_AGENT','International Sales Agent','Agent representing content for international sales',60),
 ('SYNDICATION_BUYER','Syndication Buyer','Buyer acquiring syndicated television or digital rights',70),
 ('TVOD_PLATFORM','TVOD Platform','Transactional video-on-demand platform',80)
on conflict (code) do update set label=excluded.label,description=excluded.description,sort_order=excluded.sort_order,is_active=true;

insert into bridge_private.buyer_class_catalog(code,label,description,sort_order) values
 ('ENTERPRISE_MEDIA_GROUP','Enterprise Media Group','Large multi-platform media organization',10),
 ('INDEPENDENT_DISTRIBUTION_COMPANY','Independent Distribution Company','Independent film or content distributor',20),
 ('REGIONAL_DISTRIBUTOR','Regional Distributor','Distributor operating in defined regional markets',30),
 ('NATIONAL_DISTRIBUTOR','National Distributor','Distributor operating across a national market',40),
 ('PLATFORM_OPERATOR','Platform Operator','Operator of a content platform or service',50),
 ('CONTENT_AGGREGATOR','Content Aggregator','Business aggregating and licensing content',60),
 ('SALES_AGENCY','Sales Agency','Agency representing content for licensing or sales',70),
 ('PUBLIC_INSTITUTION','Public Institution','Public-sector or cultural institution',80),
 ('OTHER','Other','Other buyer organization class',90)
on conflict (code) do update set label=excluded.label,description=excluded.description,sort_order=excluded.sort_order,is_active=true;

-- The earlier mapping migration creates this table. The guarded creation supports clean replay
-- on branches where that earlier migration has not yet been applied.
create table if not exists public.bridge_buyer_content_mappings (
  id uuid primary key default gen_random_uuid(),
  buyer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  content_category text not null check (content_category in ('FINISHED_FILM','STORY_CONCEPT')),
  title_id text references public.bridge_titles(id) on delete restrict,
  concept_submission_id uuid references public.bridge_story_concept_submissions(id) on delete restrict,
  mapping_state text not null default 'RESEARCH_MATCH' check (mapping_state in ('RESEARCH_MATCH','INTRODUCTION_PROPOSED','INTRODUCTION_APPROVED','DEAL_OPENED','DECLINED')),
  reason text not null check (length(trim(reason)) between 8 and 2000),
  evidence_url text,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_buyer_content_mapping_category_reference_check check (
    (content_category='FINISHED_FILM' and title_id is not null and concept_submission_id is null)
    or (content_category='STORY_CONCEPT' and title_id is null and concept_submission_id is not null)
  )
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_content_mappings_created_by_fkey') then
    alter table public.bridge_buyer_content_mappings add constraint bridge_buyer_content_mappings_created_by_fkey foreign key (created_by) references public.bridge_profiles(user_id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_content_mappings_updated_by_fkey') then
    alter table public.bridge_buyer_content_mappings add constraint bridge_buyer_content_mappings_updated_by_fkey foreign key (updated_by) references public.bridge_profiles(user_id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_content_mappings_evidence_url_check') then
    alter table public.bridge_buyer_content_mappings add constraint bridge_buyer_content_mappings_evidence_url_check check (evidence_url is null or evidence_url ~* '^https?://');
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_content_mappings_reason_check') then
    alter table public.bridge_buyer_content_mappings add constraint bridge_buyer_content_mappings_reason_check check (length(btrim(reason)) between 8 and 2000);
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_buyer_content_mappings_reason_max_check') then
    alter table public.bridge_buyer_content_mappings add constraint bridge_buyer_content_mappings_reason_max_check check (length(btrim(reason)) <= 2000);
  end if;
end $$;

create unique index if not exists bridge_buyer_content_mapping_film_uidx
  on public.bridge_buyer_content_mappings(buyer_user_id,title_id) where title_id is not null;
create unique index if not exists bridge_buyer_content_mapping_concept_uidx
  on public.bridge_buyer_content_mappings(buyer_user_id,concept_submission_id) where concept_submission_id is not null;
create index if not exists bridge_buyer_content_mappings_state_idx
  on public.bridge_buyer_content_mappings(mapping_state,updated_at desc);

alter table public.bridge_buyer_prospects enable row level security;
alter table public.bridge_buyer_content_mappings enable row level security;
alter table bridge_private.buyer_type_catalog enable row level security;
alter table bridge_private.buyer_class_catalog enable row level security;
alter table bridge_private.buyer_prospect_type_assignments enable row level security;
alter table bridge_private.buyer_prospect_class_assignments enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='bridge_buyer_prospects' and policyname='bridge_buyer_prospects_deny_browser_access') then
    create policy bridge_buyer_prospects_deny_browser_access on public.bridge_buyer_prospects for all to anon,authenticated using (false) with check (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='bridge_buyer_content_mappings' and policyname='bridge_buyer_content_mappings_deny_browser_access') then
    create policy bridge_buyer_content_mappings_deny_browser_access on public.bridge_buyer_content_mappings for all to anon,authenticated using (false) with check (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname='bridge_private' and tablename='buyer_type_catalog' and policyname='buyer_type_catalog_deny_browser_access') then
    create policy buyer_type_catalog_deny_browser_access on bridge_private.buyer_type_catalog for all to anon,authenticated using (false) with check (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname='bridge_private' and tablename='buyer_class_catalog' and policyname='buyer_class_catalog_deny_browser_access') then
    create policy buyer_class_catalog_deny_browser_access on bridge_private.buyer_class_catalog for all to anon,authenticated using (false) with check (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname='bridge_private' and tablename='buyer_prospect_type_assignments' and policyname='buyer_prospect_type_assignments_deny_browser_access') then
    create policy buyer_prospect_type_assignments_deny_browser_access on bridge_private.buyer_prospect_type_assignments for all to anon,authenticated using (false) with check (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname='bridge_private' and tablename='buyer_prospect_class_assignments' and policyname='buyer_prospect_class_assignments_deny_browser_access') then
    create policy buyer_prospect_class_assignments_deny_browser_access on bridge_private.buyer_prospect_class_assignments for all to anon,authenticated using (false) with check (false);
  end if;
end $$;

revoke all on public.bridge_buyer_prospects from anon,authenticated;
revoke all on public.bridge_buyer_content_mappings from anon,authenticated;
revoke all on bridge_private.buyer_type_catalog from anon,authenticated;
revoke all on bridge_private.buyer_class_catalog from anon,authenticated;
revoke all on bridge_private.buyer_prospect_type_assignments from anon,authenticated;
revoke all on bridge_private.buyer_prospect_class_assignments from anon,authenticated;
