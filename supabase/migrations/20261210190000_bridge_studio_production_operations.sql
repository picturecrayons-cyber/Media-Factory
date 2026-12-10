-- Studio Production Operations: schedule, call sheets, crew and milestones.
-- Additive, organization-scoped records. No duplicate finance or storage ledger is created.

create table if not exists public.bridge_studio_schedule_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  event_type text not null check (event_type in ('PRE_PRODUCTION','SHOOT','POST_PRODUCTION','DELIVERY','OTHER')),
  label text not null check (length(trim(label)) > 0),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  location text,
  status text not null default 'PLANNED' check (status in ('PLANNED','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED')),
  notes text,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  check (ends_at > starts_at)
);

create index if not exists bridge_studio_schedule_org_start_idx
  on public.bridge_studio_schedule_events(organization_id, starts_at);
create index if not exists bridge_studio_schedule_title_idx
  on public.bridge_studio_schedule_events(title_id, starts_at);

create table if not exists public.bridge_studio_call_sheets (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  call_time timestamptz not null,
  location text not null check (length(trim(location)) > 0),
  instructions text,
  status text not null default 'DRAFT' check (status in ('DRAFT','ISSUED','CANCELLED')),
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id),
  foreign key (event_id, organization_id)
    references public.bridge_studio_schedule_events(id, organization_id) on delete restrict
);

create index if not exists bridge_studio_call_sheets_title_idx
  on public.bridge_studio_call_sheets(title_id, call_time);

create table if not exists public.bridge_studio_crew_assignments (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  member_user_id text references public.bridge_profiles(user_id) on delete restrict,
  crew_name text not null check (length(trim(crew_name)) > 0),
  crew_role text not null check (length(trim(crew_role)) > 0),
  contact_email text,
  status text not null default 'INVITED' check (status in ('INVITED','CONFIRMED','DECLINED','REMOVED')),
  notes text,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (event_id, organization_id)
    references public.bridge_studio_schedule_events(id, organization_id) on delete restrict,
  check (contact_email is null or length(trim(contact_email)) <= 320)
);

create unique index if not exists bridge_studio_crew_member_event_uidx
  on public.bridge_studio_crew_assignments(event_id, member_user_id)
  where member_user_id is not null;
create index if not exists bridge_studio_crew_event_idx
  on public.bridge_studio_crew_assignments(event_id, status);

create table if not exists public.bridge_studio_production_milestones (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  milestone_key text not null check (length(trim(milestone_key)) > 0),
  label text not null check (length(trim(label)) > 0),
  status text not null default 'NOT_STARTED' check (status in ('NOT_STARTED','IN_PROGRESS','BLOCKED','COMPLETED','CANCELLED')),
  due_at timestamptz,
  completed_at timestamptz,
  notes text,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (title_id, milestone_key)
);

create index if not exists bridge_studio_milestones_org_title_idx
  on public.bridge_studio_production_milestones(organization_id, title_id, due_at);

alter table public.bridge_studio_schedule_events enable row level security;
alter table public.bridge_studio_schedule_events force row level security;
alter table public.bridge_studio_call_sheets enable row level security;
alter table public.bridge_studio_call_sheets force row level security;
alter table public.bridge_studio_crew_assignments enable row level security;
alter table public.bridge_studio_crew_assignments force row level security;
alter table public.bridge_studio_production_milestones enable row level security;
alter table public.bridge_studio_production_milestones force row level security;

revoke all privileges on table public.bridge_studio_schedule_events from public, anon, authenticated;
revoke all privileges on table public.bridge_studio_call_sheets from public, anon, authenticated;
revoke all privileges on table public.bridge_studio_crew_assignments from public, anon, authenticated;
revoke all privileges on table public.bridge_studio_production_milestones from public, anon, authenticated;

grant all privileges on table public.bridge_studio_schedule_events to postgres, service_role;
grant all privileges on table public.bridge_studio_call_sheets to postgres, service_role;
grant all privileges on table public.bridge_studio_crew_assignments to postgres, service_role;
grant all privileges on table public.bridge_studio_production_milestones to postgres, service_role;

create policy bridge_studio_schedule_events_deny_browser
  on public.bridge_studio_schedule_events for all to anon, authenticated
  using (false) with check (false);
create policy bridge_studio_call_sheets_deny_browser
  on public.bridge_studio_call_sheets for all to anon, authenticated
  using (false) with check (false);
create policy bridge_studio_crew_assignments_deny_browser
  on public.bridge_studio_crew_assignments for all to anon, authenticated
  using (false) with check (false);
create policy bridge_studio_milestones_deny_browser
  on public.bridge_studio_production_milestones for all to anon, authenticated
  using (false) with check (false);
