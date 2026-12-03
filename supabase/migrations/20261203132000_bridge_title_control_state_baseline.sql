-- Add the private title hold/block controls required by Bridge publication gates.
-- Existing Testing tables are preserved by IF NOT EXISTS. No records are seeded.
-- Browser roles remain denied; only server-side service access is granted.

create table if not exists public.bridge_title_controls (
  title_id text primary key references public.bridge_titles(id) on delete restrict,
  control_state text not null default 'CLEAR'
    check (control_state in ('CLEAR','HOLD','BLOCK')),
  reason text,
  set_by text,
  set_at timestamptz,
  released_by text,
  released_at timestamptz,
  release_reason text,
  updated_at timestamptz not null default now(),
  constraint bridge_title_controls_consistency check (
    (control_state = 'CLEAR' and reason is null and set_by is null and set_at is null)
    or
    (control_state in ('HOLD','BLOCK')
      and length(trim(coalesce(reason,''))) >= 8
      and set_by is not null
      and set_at is not null)
  )
);

create table if not exists public.bridge_title_control_events (
  id bigserial primary key,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  control_state text not null check (control_state in ('HOLD','BLOCK','CLEAR')),
  action text not null check (action in ('SET_HOLD','SET_BLOCK','RELEASE_HOLD','UNBLOCK')),
  reason text not null check (length(trim(reason)) >= 8),
  actor_user_id text not null,
  created_at timestamptz not null default now()
);

create index if not exists bridge_title_control_events_title_created_idx
  on public.bridge_title_control_events(title_id, created_at desc);

alter table public.bridge_title_controls enable row level security;
alter table public.bridge_title_controls force row level security;
alter table public.bridge_title_control_events enable row level security;
alter table public.bridge_title_control_events force row level security;

do $deny_browser$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='bridge_title_controls'
      and policyname='deny_browser_access'
  ) then
    create policy deny_browser_access on public.bridge_title_controls
      for all to anon, authenticated using (false) with check (false);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='bridge_title_control_events'
      and policyname='deny_browser_access'
  ) then
    create policy deny_browser_access on public.bridge_title_control_events
      for all to anon, authenticated using (false) with check (false);
  end if;
end
$deny_browser$;

revoke all privileges on table public.bridge_title_controls from public, anon, authenticated;
revoke all privileges on table public.bridge_title_control_events from public, anon, authenticated;
grant all privileges on table public.bridge_title_controls to service_role;
grant all privileges on table public.bridge_title_control_events to service_role;
grant usage, select on sequence public.bridge_title_control_events_id_seq to service_role;

comment on table public.bridge_title_controls is
  'Server-only title publication hold/block state. No browser-role access.';
comment on table public.bridge_title_control_events is
  'Append-only server-side audit events for title holds, blocks and releases.';
