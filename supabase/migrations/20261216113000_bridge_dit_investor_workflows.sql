-- DIT task assignment and investor opportunity/application workflows.
-- Tables remain server-only: browser roles receive no direct privileges.
alter table public.bridge_dit_ingest_sessions
  add column if not exists assigned_user_id text;

-- Preserve assignment only where the original creator is still an active DIT member.
-- Legacy sessions without a verified DIT assignee remain unassigned and are not visible
-- to DIT operators until a Studio Owner assigns them through the audited reassignment flow.
update public.bridge_dit_ingest_sessions s
set assigned_user_id = s.created_by
where s.assigned_user_id is null
  and exists (
    select 1 from public.bridge_organization_memberships m
    join public.bridge_profiles p on p.user_id = m.user_id
    where m.organization_id = s.organization_id
      and m.user_id = s.created_by
      and m.membership_role = 'dit'
      and m.status = 'active'
      and p.account_type = 'studio'
      and p.email_verified = true
      and p.organization_id = s.organization_id
  );

create index if not exists bridge_dit_ingest_sessions_assignee_idx
  on public.bridge_dit_ingest_sessions (organization_id, assigned_user_id, created_at desc);

create table if not exists public.bridge_investor_opportunities (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 3 and 180),
  summary text not null check (length(trim(summary)) between 10 and 5000),
  minimum_investment_paise bigint check (minimum_investment_paise is null or minimum_investment_paise >= 0),
  target_amount_paise bigint check (target_amount_paise is null or target_amount_paise >= 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'DRAFT' check (status in ('DRAFT','OPEN','CLOSED','WITHDRAWN')),
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bridge_investor_opportunities_status_idx
  on public.bridge_investor_opportunities (status, created_at desc);

create table if not exists public.bridge_investor_applications (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_investor_opportunities(id) on delete restrict,
  investor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  interest_note text not null check (length(trim(interest_note)) between 10 and 2000),
  status text not null default 'SUBMITTED' check (status in ('SUBMITTED','UNDER_REVIEW','APPROVED','DECLINED','WITHDRAWN')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (opportunity_id, investor_user_id)
);

create index if not exists bridge_investor_applications_owner_idx
  on public.bridge_investor_applications (investor_user_id, created_at desc);

alter table public.bridge_investor_opportunities enable row level security;
alter table public.bridge_investor_opportunities force row level security;
alter table public.bridge_investor_applications enable row level security;
alter table public.bridge_investor_applications force row level security;

revoke all on public.bridge_investor_opportunities from public, anon, authenticated;
revoke all on public.bridge_investor_applications from public, anon, authenticated;

create table if not exists public.bridge_production_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  assigned_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  task_title text not null check (length(trim(task_title)) between 3 and 180),
  description text not null check (length(trim(description)) between 10 and 3000),
  status text not null default 'TODO' check (status in ('TODO','IN_PROGRESS','BLOCKED','DONE')),
  due_at timestamptz,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_production_tasks_assignee_idx
  on public.bridge_production_tasks (organization_id, assigned_user_id, status, created_at desc);
alter table public.bridge_production_tasks enable row level security;
alter table public.bridge_production_tasks force row level security;
revoke all on public.bridge_production_tasks from public, anon, authenticated;

create table if not exists public.bridge_studio_admin_permissions (
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  permission_key text not null check (permission_key in (
    'studio.members.manage_operational',
    'studio.invitations.manage_operational',
    'studio.production.assign',
    'studio.dit.assign'
  )),
  granted_by text not null references public.bridge_profiles(user_id) on delete restrict,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (organization_id, user_id, permission_key)
);
create index if not exists bridge_studio_admin_permissions_active_idx
  on public.bridge_studio_admin_permissions (organization_id, user_id, permission_key)
  where revoked_at is null;
alter table public.bridge_studio_admin_permissions enable row level security;
alter table public.bridge_studio_admin_permissions force row level security;
revoke all on public.bridge_studio_admin_permissions from public, anon, authenticated;
