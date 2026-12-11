-- Add a dedicated Bridge-only commercial review role.
-- This does not create public signup roles or grant QC, Legal, Finance or publication authority.
alter table public.bridge_profiles
  drop constraint if exists bridge_profiles_internal_role_chk;
alter table public.bridge_profiles
  add constraint bridge_profiles_internal_role_chk
  check (
    internal_role is null or internal_role in (
      'admin','super_admin','qc_reviewer','legal_reviewer',
      'licensing_manager','finance','viewer'
    )
  );
