-- Studio-owned milestone scheduling. Source migration only; no hosted database is changed.
create table if not exists public.bridge_studio_milestones (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  label text not null check (length(label) between 2 and 120),
  details text not null default '' check (length(details) <= 2000),
  due_at timestamptz not null,
  status text not null default 'PLANNED'
    check (status in ('PLANNED','IN_PROGRESS','COMPLETED','CANCELLED')),
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_studio_milestones_org_due_idx
  on public.bridge_studio_milestones(organization_id,due_at asc)
  where status <> 'CANCELLED';
create index if not exists bridge_studio_milestones_title_idx
  on public.bridge_studio_milestones(title_id,due_at asc);
create table if not exists public.bridge_studio_milestone_events (
  id bigserial primary key,
  milestone_id uuid not null references public.bridge_studio_milestones(id) on delete restrict,
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  action text not null check (action in ('CREATED','UPDATED','STATUS_CHANGED')),
  from_status text,
  to_status text not null check (to_status in ('PLANNED','IN_PROGRESS','COMPLETED','CANCELLED')),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists bridge_studio_milestone_events_org_idx
  on public.bridge_studio_milestone_events(organization_id,created_at desc);
alter table public.bridge_studio_milestones enable row level security;
alter table public.bridge_studio_milestone_events enable row level security;
revoke all on public.bridge_studio_milestones,public.bridge_studio_milestone_events from public,anon,authenticated,service_role;
grant select,insert,update on public.bridge_studio_milestones to service_role;
grant select,insert on public.bridge_studio_milestone_events to service_role;
revoke all on sequence public.bridge_studio_milestone_events_id_seq from public,anon,authenticated,service_role;
grant usage,select on sequence public.bridge_studio_milestone_events_id_seq to service_role;
create or replace function public.bridge_reject_studio_milestone_event_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'Studio milestone history is append-only'; end;
$$;
revoke all on function public.bridge_reject_studio_milestone_event_mutation() from public,anon,authenticated;
drop trigger if exists bridge_studio_milestone_events_immutable on public.bridge_studio_milestone_events;
create trigger bridge_studio_milestone_events_immutable before update or delete
on public.bridge_studio_milestone_events for each row
execute function public.bridge_reject_studio_milestone_event_mutation();
