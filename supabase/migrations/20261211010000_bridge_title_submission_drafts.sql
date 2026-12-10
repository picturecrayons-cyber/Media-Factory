-- Server-only resumable Creator/Studio film submission drafts.
-- This is separate from immutable owner submission packages and reviewer evidence records.

create table if not exists public.bridge_title_submission_drafts (
  id uuid primary key,
  title_id text not null unique references public.bridge_titles(id) on delete cascade,
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  owner_account_type text not null check (owner_account_type in ('independent_creator', 'studio')),
  owner_organization_id uuid references public.bridge_organizations(id) on delete restrict,
  payload jsonb not null default '{}'::jsonb,
  current_step smallint not null default 0 check (current_step between 0 and 4),
  draft_status text not null default 'DRAFT' check (draft_status in ('DRAFT', 'SUBMITTED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (owner_account_type = 'studio' and owner_organization_id is not null)
    or
    (owner_account_type = 'independent_creator' and owner_organization_id is null)
  )
);

create index if not exists bridge_title_submission_drafts_creator_resume_idx
  on public.bridge_title_submission_drafts (owner_user_id, updated_at desc)
  where draft_status = 'DRAFT';

create index if not exists bridge_title_submission_drafts_studio_resume_idx
  on public.bridge_title_submission_drafts (owner_organization_id, updated_at desc)
  where draft_status = 'DRAFT';

alter table public.bridge_title_submission_drafts enable row level security;

drop policy if exists bridge_title_submission_drafts_deny_browser_access
  on public.bridge_title_submission_drafts;

create policy bridge_title_submission_drafts_deny_browser_access
  on public.bridge_title_submission_drafts
  for all to anon, authenticated
  using (false)
  with check (false);

revoke all privileges on table public.bridge_title_submission_drafts from public, anon, authenticated;
grant all privileges on table public.bridge_title_submission_drafts to service_role;

comment on table public.bridge_title_submission_drafts is
  'Private server-side resumable submission payloads. Separate from immutable owner submission packages; Creator/Studio access is enforced by Bridge server functions.';
