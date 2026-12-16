begin;

-- Existing Bridge tables remain private to their established authenticated policies.
-- This migration adds a separate, explicit publication registry for the public Bridge catalog.
alter table public.bridge_titles enable row level security;
alter table public.bridge_assets enable row level security;
alter table public.bridge_deals enable row level security;
alter table public.bridge_rights_grants enable row level security;
alter table public.bridge_profiles enable row level security;

-- A stale overlapping constraint restricted this column to TEST/UNCLASSIFIED,
-- contradicting the canonical constraint that also permits PRODUCTION/LEGACY.
-- Keep the canonical bridge_titles_record_classification_check constraint.
alter table public.bridge_titles
  drop constraint if exists bridge_titles_record_classification_allowed;

create table if not exists public.bridge_public_catalog_publications (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  platform text not null default 'bridge' check (platform = 'bridge'),
  status text not null default 'DRAFT'
    check (status in ('DRAFT', 'PUBLISHED', 'REVOKED')),
  is_published boolean not null default false,
  published_at timestamptz,
  published_by text,
  revoked_at timestamptz,
  revoked_by text,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_public_catalog_publication_state_check check (
    (status = 'DRAFT' and is_published = false and published_at is null and revoked_at is null)
    or
    (status = 'PUBLISHED' and is_published = true and published_at is not null
      and published_by is not null and revoked_at is null)
    or
    (status = 'REVOKED' and is_published = false and published_at is not null
      and revoked_at is not null and revoked_by is not null)
  ),
  constraint bridge_public_catalog_title_platform_unique unique (title_id, platform)
);

create index if not exists bridge_public_catalog_publications_live_idx
  on public.bridge_public_catalog_publications (published_at desc)
  where platform = 'bridge' and status = 'PUBLISHED' and is_published = true;

alter table public.bridge_public_catalog_publications enable row level security;
alter table public.bridge_public_catalog_publications force row level security;
revoke all on table public.bridge_public_catalog_publications from public, anon, authenticated;
grant select (title_id, platform, status, is_published, published_at)
  on table public.bridge_public_catalog_publications to anon, authenticated;
grant select, insert, update on table public.bridge_public_catalog_publications to service_role;

drop policy if exists bridge_public_catalog_published_read on public.bridge_public_catalog_publications;
create policy bridge_public_catalog_published_read
  on public.bridge_public_catalog_publications
  for select to anon, authenticated
  using (platform = 'bridge' and status = 'PUBLISHED' and is_published = true);

create table if not exists public.bridge_public_catalog_publication_events (
  id uuid primary key default gen_random_uuid(),
  publication_id uuid not null references public.bridge_public_catalog_publications(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  event_type text not null check (event_type in ('DRAFTED', 'PUBLISHED', 'REVOKED')),
  actor_user_id text not null,
  reason text not null check (length(btrim(reason)) between 3 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists bridge_public_catalog_publication_events_title_idx
  on public.bridge_public_catalog_publication_events (title_id, created_at desc);

alter table public.bridge_public_catalog_publication_events enable row level security;
alter table public.bridge_public_catalog_publication_events force row level security;
revoke all on table public.bridge_public_catalog_publication_events from public, anon, authenticated;
grant select, insert on table public.bridge_public_catalog_publication_events to service_role;

-- Public access is granted through column-limited base-table privileges and
-- row-level policies. The view runs as the invoking role, so RLS remains active.
-- No raw storage keys, document URLs, QC notes, pricing, deal terms or owner IDs are selected.
revoke all on table public.bridge_titles from public, anon;
grant select (
  id, slug, name, name_ml, synopsis, language, year, runtime_minutes, content_type, genres,
  status, record_classification, is_internal_test, archived_at, merged_into_title_id
) on table public.bridge_titles to anon;

drop policy if exists bridge_public_published_title_read on public.bridge_titles;
create policy bridge_public_published_title_read
  on public.bridge_titles
  for select to anon, authenticated
  using (
    status in ('LIVE_FOR_BUYERS', 'IN_NEGOTIATION', 'LICENSED', 'DELIVERED')
    and record_classification = 'PRODUCTION'
    and is_internal_test = false
    and archived_at is null
    and merged_into_title_id is null
    and exists (
      select 1
      from public.bridge_public_catalog_publications p
      where p.title_id = bridge_titles.id
        and p.platform = 'bridge'
        and p.status = 'PUBLISHED'
        and p.is_published = true
    )
  );

create or replace view public.public_bridge_titles_view
with (security_barrier = true, security_invoker = true)
as
select
  t.id,
  t.slug,
  t.name,
  t.name_ml,
  t.synopsis,
  t.language,
  t.year,
  t.runtime_minutes,
  t.content_type,
  t.genres,
  p.published_at
from public.bridge_titles t
join public.bridge_public_catalog_publications p
  on p.title_id = t.id
where p.platform = 'bridge'
  and p.status = 'PUBLISHED'
  and p.is_published = true
  and t.status in ('LIVE_FOR_BUYERS', 'IN_NEGOTIATION', 'LICENSED', 'DELIVERED')
  and t.record_classification = 'PRODUCTION'
  and t.is_internal_test = false
  and t.archived_at is null
  and t.merged_into_title_id is null;

revoke all on table public.bridge_assets from public, anon;
revoke all on table public.bridge_deals from public, anon;
revoke all on table public.bridge_rights_grants from public, anon;
revoke all on table public.bridge_profiles from public, anon;
revoke all on table public.public_bridge_titles_view from public, anon, authenticated;
grant select on table public.public_bridge_titles_view to anon, authenticated;

comment on view public.public_bridge_titles_view is
  'Public-safe Bridge catalog projection. Only explicitly published Bridge production titles are visible.';

commit;
