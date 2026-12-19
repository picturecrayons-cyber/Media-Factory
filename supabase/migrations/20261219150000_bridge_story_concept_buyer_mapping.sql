-- Story/Concept review -> private Buyer mapping (Abijith, 2026-12-19).
-- Super Admin shortlists a paid/studio concept, then maps it privately to
-- selected approved buyer accounts for original series / film / documentary
-- consideration. Concept text is visible only to mapped buyers; the
-- submission fee transfers no rights -- buyer use needs a separate
-- creator agreement. Server-runtime only tables (RLS deny-all).
create table if not exists public.bridge_story_concept_submissions (
  id uuid primary key default gen_random_uuid(),
  title_id text not null unique references public.bridge_titles(id) on delete cascade,
  logline text, synopsis text, treatment_url text, screenplay_url text,
  genre text[] default '{}', estimated_budget_range text,
  target_platforms text[] default '{}',
  curation_status text not null default 'PENDING'
    check (curation_status in ('PENDING','UNDER_REVIEW','APPROVED','REJECTED','INTRODUCED_TO_BUYERS')),
  admin_notes text, introduced_to_buyers_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.bridge_story_concept_submissions
  add column if not exists review_note text,
  add column if not exists info_requested_at timestamptz,
  add column if not exists creator_name_consent boolean not null default false;

create table if not exists public.bridge_story_concept_buyer_mappings (
  id uuid primary key default gen_random_uuid(),
  concept_id uuid not null references public.bridge_story_concept_submissions(id) on delete cascade,
  buyer_user_id text not null,
  format_tags text[] not null default '{}',
  status text not null default 'active' check (status in ('active','revoked')),
  mapped_by text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (concept_id, buyer_user_id)
);
create table if not exists public.bridge_story_concept_buyer_views (
  id uuid primary key default gen_random_uuid(),
  concept_id uuid not null references public.bridge_story_concept_submissions(id) on delete cascade,
  buyer_user_id text not null,
  viewed_at timestamptz not null default now()
);
create index if not exists bridge_story_mapping_buyer_idx
  on public.bridge_story_concept_buyer_mappings (buyer_user_id, status, created_at desc);
create index if not exists bridge_story_views_concept_idx
  on public.bridge_story_concept_buyer_views (concept_id, viewed_at desc);
-- Reuse bridge_buyer_interest for Express interest (create if the
-- migrations/ ledger does not carry it yet; unique per buyer).
create table if not exists public.bridge_buyer_interest (
  id uuid primary key default gen_random_uuid(),
  concept_submission_id uuid not null references public.bridge_story_concept_submissions(id) on delete cascade,
  buyer_user_id text not null,
  interest_level text not null default 'VIEWED'
    check (interest_level in ('VIEWED','INTERESTED','REQUESTED_MATERIALS','PASSED')),
  notes text,
  created_at timestamptz not null default now()
);

create unique index if not exists bridge_buyer_interest_unique_idx
  on public.bridge_buyer_interest (concept_submission_id, buyer_user_id);
alter table public.bridge_story_concept_submissions enable row level security;
alter table public.bridge_buyer_interest enable row level security;
alter table public.bridge_story_concept_buyer_mappings enable row level security;
alter table public.bridge_story_concept_buyer_views enable row level security;
revoke all on public.bridge_story_concept_buyer_mappings from public, anon, authenticated;
revoke all on public.bridge_story_concept_buyer_views from public, anon, authenticated;
grant select, insert, update, delete on public.bridge_story_concept_buyer_mappings to service_role;
grant select, insert, update, delete on public.bridge_story_concept_buyer_views to service_role;
drop policy if exists deny_anon_authenticated_story_mappings on public.bridge_story_concept_buyer_mappings;
create policy deny_anon_authenticated_story_mappings on public.bridge_story_concept_buyer_mappings
  for all to anon, authenticated using (false) with check (false);
drop policy if exists deny_anon_authenticated_story_views on public.bridge_story_concept_buyer_views;
create policy deny_anon_authenticated_story_views on public.bridge_story_concept_buyer_views
  for all to anon, authenticated using (false) with check (false);

revoke all on public.bridge_story_concept_submissions from public, anon, authenticated;
revoke all on public.bridge_buyer_interest from public, anon, authenticated;
grant select, insert, update, delete on public.bridge_story_concept_submissions to service_role;
grant select, insert, update, delete on public.bridge_buyer_interest to service_role;
