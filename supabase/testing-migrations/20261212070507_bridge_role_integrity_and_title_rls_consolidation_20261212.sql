-- TESTING PROJECT ONLY: consolidate the audited Bridge title SELECT policies.
-- This is not part of the canonical Production migration stream.
-- Production currently has a different title SELECT policy baseline.
-- This migration does not change Production or approve any title rights.

begin;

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
    raise exception 'bridge_titles_authorized_select differs from audited Testing baseline; refusing consolidation';
  end if;

  if v_operational is distinct from 'private.bridge_has_title_operational_access(id)' then
    raise exception 'bridge_titles_operational_assignment_select differs from audited Testing baseline; refusing consolidation';
  end if;
end
$$;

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

commit;
