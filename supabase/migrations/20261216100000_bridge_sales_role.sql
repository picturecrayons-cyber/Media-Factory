-- Dedicated least-privilege Sales staff role.
-- This migration changes only the accepted internal_role vocabulary; it does not
-- assign the role to any account or change existing profile rows.
alter table public.bridge_profiles
  drop constraint if exists bridge_profiles_internal_role_check;

alter table public.bridge_profiles
  add constraint bridge_profiles_internal_role_check
  check (
    internal_role is null
    or internal_role = any (
      array['admin','super_admin','qc_reviewer','legal_reviewer','finance','sales','viewer']::text[]
    )
  );

comment on column public.bridge_profiles.internal_role is
  'Server-validated internal role. Sales is restricted to lead, pipeline and revenue read workflows; no legal, QC, rights, admin or publication authority.';
