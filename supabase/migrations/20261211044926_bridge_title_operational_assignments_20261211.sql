-- Title-scoped operational access. This is deliberately separate from
-- canonical title ownership, Studio membership, Legal/QC reviewer assignment,
-- buyer access, and investor access.
create table if not exists public.bridge_title_operational_assignments (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  assignee_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  assignment_role text not null
    check (assignment_role in ('TITLE_READER', 'TITLE_METADATA_EDITOR')),
  status text not null default 'ACTIVE'
    check (status in ('ACTIVE', 'REVOKED')),
  assigned_by text not null references public.bridge_profiles(user_id) on delete restrict,
  reason text not null check (length(trim(reason)) between 3 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by text references public.bridge_profiles(user_id) on delete restrict,
  revoke_reason text,
  constraint bridge_title_operational_assignment_revocation_consistent
    check (
      (status = 'ACTIVE' and revoked_at is null and revoked_by is null and revoke_reason is null)
      or
      (status = 'REVOKED' and revoked_at is not null and revoked_by is not null
        and revoke_reason is not null and length(trim(revoke_reason)) >= 3)
    )
);

create index if not exists bridge_title_operational_assignments_assignee_idx
  on public.bridge_title_operational_assignments (assignee_user_id, status, title_id);

create index if not exists bridge_title_operational_assignments_title_idx
  on public.bridge_title_operational_assignments (title_id, status);

create unique index if not exists bridge_title_operational_assignments_one_active
  on public.bridge_title_operational_assignments (title_id, assignee_user_id)
  where status = 'ACTIVE';

alter table public.bridge_title_operational_assignments enable row level security;
revoke all privileges on table public.bridge_title_operational_assignments from public, anon, authenticated;
grant all privileges on table public.bridge_title_operational_assignments to postgres, service_role;

-- A narrowly scoped read helper. It grants no ownership, mutation, evidence,
-- review, licensing, finance, publication, asset, or playback capability.
-- Use auth.uid() and the identity-link table directly so this helper is
-- portable across the canonical replay schema and the Testing schema.
create or replace function private.bridge_has_title_operational_access(p_title_id text)
returns boolean
language sql
stable
security definer
set search_path to ''
set row_security = off
as $function$
  select exists (
    select 1
    from public.bridge_title_operational_assignments a
    join public.bridge_profiles p on p.user_id = a.assignee_user_id
    where a.title_id = p_title_id
      and a.status = 'ACTIVE'
      and p.email_verified = true
      and p.internal_role is null
      and p.account_type in ('independent_creator', 'studio')
      and (
        a.assignee_user_id = (select auth.uid())::text
        or exists (
          select 1
          from public.bridge_loop_identity_links l
          where l.bridge_user_id = a.assignee_user_id
            and l.auth_user_id = (select auth.uid())
        )
      )
  );
$function$;

revoke all on function private.bridge_has_title_operational_access(text) from public, anon;
grant execute on function private.bridge_has_title_operational_access(text) to authenticated, service_role;

drop policy if exists bridge_titles_operational_assignment_select on public.bridge_titles;
create policy bridge_titles_operational_assignment_select
  on public.bridge_titles
  for select
  to authenticated
  using (private.bridge_has_title_operational_access(id));
