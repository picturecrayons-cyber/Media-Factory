-- Dedicated Creator/Studio title ingest sessions. This is separate from DIT camera-card evidence.
-- Additive only: no title, asset, QC, rights, payment or publication records are changed.
create table if not exists public.bridge_title_ingest_sessions (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  owner_organization_id uuid references public.bridge_organizations(id) on delete restrict,
  status text not null default 'ACTIVE'
    check (status in ('ACTIVE', 'COMPLETED', 'CANCELLED')),
  started_by text not null references public.bridge_profiles(user_id) on delete restrict,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((status = 'COMPLETED') = (completed_at is not null))
);
create unique index if not exists bridge_title_ingest_one_active_per_title
  on public.bridge_title_ingest_sessions(title_id) where status = 'ACTIVE';
create index if not exists bridge_title_ingest_owner_recent_idx
  on public.bridge_title_ingest_sessions(owner_user_id, started_at desc);
create index if not exists bridge_title_ingest_org_recent_idx
  on public.bridge_title_ingest_sessions(owner_organization_id, started_at desc);
alter table public.bridge_title_ingest_sessions enable row level security;
revoke all privileges on table public.bridge_title_ingest_sessions from public, anon, authenticated;

alter table public.bridge_assets
  add column if not exists ingest_session_id uuid
  references public.bridge_title_ingest_sessions(id) on delete set null;
create index if not exists bridge_assets_ingest_session_idx
  on public.bridge_assets(ingest_session_id) where ingest_session_id is not null;
