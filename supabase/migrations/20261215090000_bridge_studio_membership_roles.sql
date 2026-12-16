-- Add organization-scoped public Studio roles without changing existing memberships.
-- Legacy 'member' and 'dit' values remain valid for backwards compatibility.
-- This migration is additive and must be applied only through the separately
-- approved migration/release process; this PR does not apply it to Production.
alter table public.bridge_organization_memberships
  drop constraint if exists bridge_organization_memberships_membership_role_check;

alter table public.bridge_organization_memberships
  add constraint bridge_organization_memberships_membership_role_check
  check (membership_role in (
    'owner',
    'admin',
    'producer',
    'finance',
    'project_member',
    'read_only',
    'member',
    'dit'
  ));
