create table if not exists public.bridge_buyer_prospects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_normalized text generated always as (lower(regexp_replace(trim(name), '\s+', ' ', 'g'))) stored,
  source_description text not null default '',
  source_categories text[] not null default '{}',
  source_additional_category_count integer not null default 0 check (source_additional_category_count >= 0),
  source_name text not null default 'Filmhub Channel Partners catalogue',
  source_reference text,
  official_website text,
  headquarters_country text,
  buyer_type text,
  territories text[] not null default '{}',
  preferred_languages text[] not null default '{}',
  licensing_models text[] not null default '{}',
  public_contact_email text,
  public_contact_url text,
  verification_status text not null default 'UNVERIFIED'
    check (verification_status in ('UNVERIFIED','RESEARCHING','VERIFIED','REJECTED')),
  prospect_status text not null default 'IMPORTED'
    check (prospect_status in ('IMPORTED','RESEARCHING','CONTACTED','APPLIED','ACTIVE','INACTIVE','REJECTED')),
  verification_notes text,
  source_verified_at timestamptz,
  imported_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (name_normalized)
);

create index if not exists bridge_buyer_prospects_status_idx
  on public.bridge_buyer_prospects (prospect_status, verification_status);
create index if not exists bridge_buyer_prospects_categories_gin_idx
  on public.bridge_buyer_prospects using gin (source_categories);

alter table public.bridge_buyer_prospects enable row level security;

drop policy if exists bridge_buyer_prospects_admin_select on public.bridge_buyer_prospects;
create policy bridge_buyer_prospects_admin_select
  on public.bridge_buyer_prospects for select to authenticated
  using (exists (
    select 1 from public.bridge_profiles p
    where p.user_id = auth.uid()::text
      and p.internal_role in ('super_admin','admin')
  ));

drop policy if exists bridge_buyer_prospects_admin_insert on public.bridge_buyer_prospects;
create policy bridge_buyer_prospects_admin_insert
  on public.bridge_buyer_prospects for insert to authenticated
  with check (exists (
    select 1 from public.bridge_profiles p
    where p.user_id = auth.uid()::text
      and p.internal_role in ('super_admin','admin')
  ));

drop policy if exists bridge_buyer_prospects_admin_update on public.bridge_buyer_prospects;
create policy bridge_buyer_prospects_admin_update
  on public.bridge_buyer_prospects for update to authenticated
  using (exists (
    select 1 from public.bridge_profiles p
    where p.user_id = auth.uid()::text
      and p.internal_role in ('super_admin','admin')
  ))
  with check (exists (
    select 1 from public.bridge_profiles p
    where p.user_id = auth.uid()::text
      and p.internal_role in ('super_admin','admin')
  ));

revoke all on public.bridge_buyer_prospects from anon;
grant select, insert, update on public.bridge_buyer_prospects to authenticated;