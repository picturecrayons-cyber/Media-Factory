begin;

alter table public.bridge_titles
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by text,
  add column if not exists archive_reason text,
  add column if not exists previous_status text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_titles'::regclass
      and conname = 'bridge_titles_archive_state_check'
  ) then
    alter table public.bridge_titles
      add constraint bridge_titles_archive_state_check check (
        (archived_at is null and archived_by is null and archive_reason is null and previous_status is null)
        or
        (archived_at is not null and archived_by is not null
          and length(btrim(archive_reason)) between 3 and 2000
          and previous_status = 'DRAFT')
      ) not valid;
  end if;
end
$$;

create table if not exists public.bridge_title_archive_events (
  id bigserial primary key,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  action text not null check (action in ('ARCHIVED', 'RESTORED')),
  actor_user_id text not null references public.bridge_profiles(user_id),
  actor_role text not null,
  organization_id uuid,
  previous_state jsonb not null,
  new_state jsonb not null,
  reason text not null check (length(btrim(reason)) between 3 and 2000),
  request_id text,
  created_at timestamptz not null default now()
);

create index if not exists bridge_title_archive_events_title_created_idx
  on public.bridge_title_archive_events (title_id, created_at desc);

alter table public.bridge_title_archive_events enable row level security;
revoke all privileges on table public.bridge_title_archive_events from public, anon, authenticated;
grant all privileges on table public.bridge_title_archive_events to service_role;

create or replace function public.bridge_reject_title_archive_event_mutation()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
begin
  raise exception 'Title archive event ledger is append-only';
end
$function$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.bridge_title_archive_events'::regclass
      and tgname = 'bridge_title_archive_events_immutable'
      and not tgisinternal
  ) then
    create trigger bridge_title_archive_events_immutable
      before update or delete on public.bridge_title_archive_events
      for each row execute function public.bridge_reject_title_archive_event_mutation();
  end if;
end
$$;

commit;
