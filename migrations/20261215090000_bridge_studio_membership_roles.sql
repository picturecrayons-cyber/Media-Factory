-- Expand organization-scoped Studio roles. Existing member and DIT rows remain valid.
alter table public.bridge_organization_memberships
  drop constraint if exists bridge_organization_memberships_membership_role_check;

alter table public.bridge_organization_memberships
  add constraint bridge_organization_memberships_membership_role_check
  check (membership_role in (
    'owner', 'admin', 'producer', 'finance',
    'project_member', 'read_only', 'member', 'dit'
  ));
