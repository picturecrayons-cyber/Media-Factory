-- Canonical Studio operations schema.
-- Reconciles the Testing-only production project, schedule and invite tables
-- into version-controlled migrations. No business rows are created or copied.
-- Browser roles have no table privileges; authenticated operations must pass
-- through server functions that verify the actor and active organization membership.

begin;

create table if not exists public.bridge_production_projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  name text not null,
  project_code text,
  production_type text not null default 'FEATURE',
  status text not null default 'PRE_PRODUCTION',
  planned_start_date date,
  planned_end_date date,
  primary_location text,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_production_projects_name_check check (length(trim(name)) >= 2),
  constraint bridge_production_projects_production_type_check
    check (production_type in ('FEATURE','SHORT','SERIES','DOCUMENTARY','OTHER')),
  constraint bridge_production_projects_status_check
    check (status in ('PRE_PRODUCTION','IN_PRODUCTION','WRAP','POST_PRODUCTION','COMPLETED','ON_HOLD')),
  constraint bridge_production_projects_dates_check
    check (planned_start_date is null or planned_end_date is null or planned_end_date >= planned_start_date)
);

create index if not exists bridge_production_projects_created_by_idx
  on public.bridge_production_projects(created_by);
create index if not exists bridge_production_projects_org_updated_idx
  on public.bridge_production_projects(organization_id, updated_at desc);
create index if not exists bridge_production_projects_updated_by_idx
  on public.bridge_production_projects(updated_by);
create unique index if not exists bridge_production_projects_org_code_uidx
  on public.bridge_production_projects(organization_id, lower(project_code))
  where project_code is not null and length(trim(project_code)) > 0;

create table if not exists public.bridge_production_schedule_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  event_type text not null,
  event_name text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  location text,
  notes text,
  status text not null default 'SCHEDULED',
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_production_schedule_events_time_check check (ends_at > starts_at),
  constraint bridge_production_schedule_events_event_name_check
    check (length(trim(event_name)) between 1 and 180),
  constraint bridge_production_schedule_events_event_type_check
    check (event_type in ('PRE_PRODUCTION','SHOOT_DAY','WRAP','DIT_HANDOFF','POST_PRODUCTION','DELIVERY','OTHER')),
  constraint bridge_production_schedule_events_location_check
    check (location is null or length(location) <= 240),
  constraint bridge_production_schedule_events_notes_check
    check (notes is null or length(notes) <= 4000),
  constraint bridge_production_schedule_events_status_check
    check (status in ('SCHEDULED','IN_PROGRESS','COMPLETED','CANCELLED'))
);

create index if not exists bridge_production_schedule_org_start_idx
  on public.bridge_production_schedule_events(organization_id, starts_at);
create index if not exists bridge_production_schedule_title_start_idx
  on public.bridge_production_schedule_events(title_id, starts_at);

create table if not exists public.bridge_studio_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  email text not null,
  membership_role text not null,
  invited_by text not null references public.bridge_profiles(user_id) on delete restrict,
  token_hash char(64) not null unique,
  expires_at timestamptz not null,
  accepted_by text references public.bridge_profiles(user_id) on delete restrict,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint bridge_studio_invites_email_check check (length(trim(email)) between 3 and 320),
  constraint bridge_studio_invites_membership_role_check
    check (membership_role in ('admin','producer','dit','member')),
  constraint bridge_studio_invites_token_hash_check check (token_hash ~ '^[a-f0-9]{64}$'),
  constraint bridge_studio_invites_acceptance_pair_check
    check ((accepted_at is null) = (accepted_by is null)),
  constraint bridge_studio_invites_not_accepted_and_revoked_check
    check (accepted_at is null or revoked_at is null)
);

create index if not exists bridge_studio_invites_org_created_idx
  on public.bridge_studio_invites(organization_id, created_at desc);
create unique index if not exists bridge_studio_invites_pending_email_idx
  on public.bridge_studio_invites(organization_id, lower(trim(email)))
  where accepted_at is null and revoked_at is null;

-- These are server-mediated records. No browser role can read or mutate them.
do $studio_ops_security$
declare
  table_name text;
begin
  foreach table_name in array array[
    'bridge_production_projects',
    'bridge_production_schedule_events',
    'bridge_studio_invites'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('alter table public.%I force row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated', table_name);
    execute format('grant all on table public.%I to postgres, service_role', table_name);
    if not exists (
      select 1 from pg_policy
      where polrelid = format('public.%I', table_name)::regclass
        and polname = 'deny_browser_access'
    ) then
      execute format(
        'create policy deny_browser_access on public.%I for all to anon, authenticated using (false) with check (false)',
        table_name
      );
    end if;
  end loop;
end
$studio_ops_security$;

comment on table public.bridge_production_projects is
  'Studio production projects. Server-only; organization membership is verified in server functions.';
comment on table public.bridge_production_schedule_events is
  'Studio production schedule. Server-only; title ownership and organization membership are verified in server functions.';
comment on table public.bridge_studio_invites is
  'Hashed, expiring Studio invitations. Raw invitation tokens are never stored; server-only access.';

commit;
