-- Enforce the single Global Super Admin invariant at the database boundary.
-- Existing Production state was read-only checked to contain one such profile.
create unique index if not exists bridge_profiles_single_super_admin_idx
  on public.bridge_profiles (internal_role)
  where internal_role = 'super_admin';
