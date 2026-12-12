-- Candidate migration: preserve one Global Super Admin on the Studio account only.
-- Independent Creator profiles must never carry internal Super Admin privileges.
-- This migration removes invalid assignments; it does not grant any role.
-- Production promotion requires separate, explicit approval.

begin;

update public.bridge_profiles
set internal_role = null,
    updated_at = now()
where internal_role = 'super_admin'
  and account_type is distinct from 'studio';

-- Replace any earlier constraint with the exact intended invariant. This is
-- idempotent and avoids comparing pg_get_constraintdef() formatting.
alter table public.bridge_profiles
  drop constraint if exists bridge_profiles_super_admin_account_type_chk;

alter table public.bridge_profiles
  add constraint bridge_profiles_super_admin_account_type_chk
  check (
    internal_role is distinct from 'super_admin'
    or account_type is not distinct from 'studio'
  );

-- A Global Super Admin is unique across the entire Bridge profile table.
-- If more than one Studio profile still has this role, index creation fails closed.
create unique index if not exists bridge_profiles_single_global_super_admin_uidx
  on public.bridge_profiles (internal_role)
  where internal_role = 'super_admin';

commit;
