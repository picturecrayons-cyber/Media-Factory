-- Bridge account-role integrity and title SELECT policy consolidation.
-- Preview/Test first. Production promotion requires separate release approval.
-- This migration never grants roles, approves title rights, or changes publication state.

begin;

-- Fail closed if the live policy definitions differ from the audited Testing baseline.
do $$
declare
  v_authorized text;
  v_operational text;
begin
  if not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'bridge_titles'
      and c.relrowsecurity
  ) then
    raise exception 'bridge_titles RLS is not enabled; refusing policy reconciliation';
  end if;

  select regexp_replace(qual, '\s+', '', 'g')
    into v_authorized
  from pg_policies
  where schemaname = 'public'
    and tablename = 'bridge_titles'
    and policyname = 'bridge_titles_authorized_select'
    and permissive = 'PERMISSIVE'
    and roles = array['authenticated']::name[]
    and cmd = 'SELECT';

  select regexp_replace(qual, '\s+', '', 'g')
    into v_operational
  from pg_policies
  where schemaname = 'public'
    and tablename = 'bridge_titles'
    and policyname = 'bridge_titles_operational_assignment_select'
    and permissive = 'PERMISSIVE'
    and roles = array['authenticated']::name[]
    and cmd = 'SELECT';

  if v_authorized is distinct from '(bridge_private.can_read_title(id)ORprivate.bridge_has_verified_title_claim(id))' then
    raise exception 'bridge_titles_authorized_select differs from audited baseline; refusing consolidation';
  end if;

  if v_operational is distinct from 'private.bridge_has_title_operational_access(id)' then
    raise exception 'bridge_titles_operational_assignment_select differs from audited baseline; refusing consolidation';
  end if;
end
$$;

-- One permissive policy preserves the exact OR semantics of the two audited policies.
drop policy bridge_titles_operational_assignment_select on public.bridge_titles;
drop policy bridge_titles_authorized_select on public.bridge_titles;

create policy bridge_titles_authorized_select
on public.bridge_titles
for select
to authenticated
using (
  bridge_private.can_read_title(id)
  or private.bridge_has_verified_title_claim(id)
  or private.bridge_has_title_operational_access(id)
);

-- A Super Admin grant is valid only for the independent_creator founder account.
-- Remove invalid stored grants rather than allowing them to remain latent in profiles.
update public.bridge_profiles
set internal_role = null,
    updated_at = now()
where internal_role = 'super_admin'
  and account_type <> 'independent_creator';

-- Enforce the same invariant for future inserts/updates.
alter table public.bridge_profiles
  add constraint bridge_profiles_super_admin_account_type_chk
  check (
    internal_role is distinct from 'super_admin'
    or account_type = 'independent_creator'
  );

commit;
