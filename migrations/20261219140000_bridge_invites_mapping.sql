-- Super Admin one-click invitations + title audience mapping
-- (Abijith, 2026-12-19): invite Creator/Studio/Buyer/Investor/Cinema
-- Owner by email with optional title mapping, map titles to specific
-- buyer/investor accounts or all approved, invite real viewers to Loop.
-- Backend does email/notification/access/audit on the button click.
-- Private mappings are never public: rows are read only by the trusted
-- Bridge server runtime after server-side Super Admin / account checks.
-- Idempotent; NOT applied to production by this PR.

create table if not exists public.bridge_role_invites (
  id text primary key,
  email text not null,
  display_name text,
  invite_role text not null check (invite_role in ('creator','studio','buyer','investor','cinema_owner')),
  title_ids text[] not null default '{}',
  token_hash text not null unique,
  invited_by text not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_user_id text,
  revoked_at timestamptz,
  email_sent_at timestamptz,
  email_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bridge_title_audience_maps (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  channel text not null check (channel in ('buyer','investor','owner')),
  audience_scope text not null default 'account' check (audience_scope in ('account','all_approved')),
  user_id text,
  status text not null default 'active' check (status in ('active','unmapped')),
  mapped_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((audience_scope = 'account' and user_id is not null)
      or (audience_scope = 'all_approved' and user_id is null))
);
create unique index if not exists bridge_title_audience_maps_account_uq
  on public.bridge_title_audience_maps (title_id, channel, user_id)
  where audience_scope = 'account';
create unique index if not exists bridge_title_audience_maps_all_uq
  on public.bridge_title_audience_maps (title_id, channel)
  where audience_scope = 'all_approved';

create table if not exists public.bridge_loop_viewer_invites (
  id text primary key,
  email text not null,
  display_name text,
  title_id text references public.bridge_titles(id) on delete set null,
  access_kind text not null default 'rent' check (access_kind in ('rent','comp_preview')),
  comp_hours integer check (comp_hours is null or comp_hours between 1 and 168),
  token_hash text not null unique,
  invited_by text not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  email_sent_at timestamptz,
  email_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (access_kind = 'rent' or comp_hours is not null)
);

create index if not exists bridge_role_invites_email_idx
  on public.bridge_role_invites (lower(email), created_at desc);
create index if not exists bridge_role_invites_status_idx
  on public.bridge_role_invites (accepted_at, revoked_at, expires_at);
create index if not exists bridge_title_audience_maps_title_idx
  on public.bridge_title_audience_maps (title_id, channel, status);
create index if not exists bridge_title_audience_maps_user_idx
  on public.bridge_title_audience_maps (user_id, channel, status);
create index if not exists bridge_loop_viewer_invites_email_idx
  on public.bridge_loop_viewer_invites (lower(email), created_at desc);

alter table public.bridge_role_invites enable row level security;
alter table public.bridge_title_audience_maps enable row level security;
alter table public.bridge_loop_viewer_invites enable row level security;
revoke all on public.bridge_role_invites from public, anon, authenticated;
revoke all on public.bridge_title_audience_maps from public, anon, authenticated;
revoke all on public.bridge_loop_viewer_invites from public, anon, authenticated;
grant select, insert, update, delete on public.bridge_role_invites to service_role;
grant select, insert, update, delete on public.bridge_title_audience_maps to service_role;
grant select, insert, update, delete on public.bridge_loop_viewer_invites to service_role;

drop policy if exists deny_anon_authenticated_bridge_role_invites on public.bridge_role_invites;
create policy deny_anon_authenticated_bridge_role_invites
  on public.bridge_role_invites for all to anon, authenticated
  using (false) with check (false);
drop policy if exists deny_anon_authenticated_bridge_title_audience_maps on public.bridge_title_audience_maps;
create policy deny_anon_authenticated_bridge_title_audience_maps
  on public.bridge_title_audience_maps for all to anon, authenticated
  using (false) with check (false);
drop policy if exists deny_anon_authenticated_bridge_loop_viewer_invites on public.bridge_loop_viewer_invites;
create policy deny_anon_authenticated_bridge_loop_viewer_invites
  on public.bridge_loop_viewer_invites for all to anon, authenticated
  using (false) with check (false);

comment on table public.bridge_role_invites is
  'Super Admin email invitations for creator/studio/buyer/investor/cinema-owner accounts, optional title mapping applied on accept.';
comment on table public.bridge_title_audience_maps is
  'Super Admin mapping of a title to specific buyer/investor/owner accounts or all approved accounts of a channel. Private; honest rights badge derived live.';
comment on table public.bridge_loop_viewer_invites is
  'Super Admin invitations for real viewers to Crayons Loop. Rent by default; comp_preview only by explicit Super Admin choice with audit.';
