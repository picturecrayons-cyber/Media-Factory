-- Append-only, server-written Loop analytics evidence.
-- No client INSERT/UPDATE/DELETE grants; consumers read only through authorized Bridge APIs.
create table if not exists public.loop_analytics_events (
  id uuid primary key default gen_random_uuid(),
  event_id text not null unique,
  event_type text not null check (event_type in (
    'title_impression',
    'title_detail_view',
    'playback_started',
    'playback_progress',
    'playback_completed',
    'tvod_rental_captured'
  )),
  title_id text not null references public.loop_titles(id) on delete restrict,
  user_id uuid references auth.users(id) on delete set null,
  session_id uuid not null,
  occurred_at timestamptz not null default now(),
  position_seconds integer check (position_seconds is null or position_seconds >= 0),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  territory_code text check (territory_code is null or territory_code ~ '^[A-Z]{2}$'),
  source text not null default 'loop-server',
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists loop_analytics_events_title_time_idx
  on public.loop_analytics_events(title_id, occurred_at desc);
create index if not exists loop_analytics_events_type_time_idx
  on public.loop_analytics_events(event_type, occurred_at desc);

alter table public.loop_analytics_events enable row level security;
revoke all on table public.loop_analytics_events from public, anon, authenticated;
grant select, insert on table public.loop_analytics_events to service_role;

create or replace function public.loop_reject_analytics_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Loop analytics evidence is append-only';
end;
$$;

revoke all on function public.loop_reject_analytics_mutation() from public, anon, authenticated;

drop trigger if exists loop_analytics_events_no_mutation on public.loop_analytics_events;
create trigger loop_analytics_events_no_mutation
before update or delete on public.loop_analytics_events
for each row execute function public.loop_reject_analytics_mutation();
