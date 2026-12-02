-- Add the least-privilege Licensing Reviewer role to Bridge internal identities.
-- Existing role values remain valid; Finance permissions are tightened in application RBAC.
alter table public.bridge_profiles
  drop constraint if exists bridge_profiles_internal_role_chk;

alter table public.bridge_profiles
  add constraint bridge_profiles_internal_role_chk
  check (
    internal_role is null
    or internal_role in (
      'admin',
      'super_admin',
      'qc_reviewer',
      'legal_reviewer',
      'licensing_reviewer',
      'finance',
      'viewer'
    )
  );

alter table public.bridge_invites
  drop constraint if exists bridge_invites_internal_role_chk;

alter table public.bridge_invites
  add constraint bridge_invites_internal_role_chk
  check (
    internal_role in (
      'admin',
      'super_admin',
      'qc_reviewer',
      'legal_reviewer',
      'licensing_reviewer',
      'finance',
      'viewer'
    )
  );
