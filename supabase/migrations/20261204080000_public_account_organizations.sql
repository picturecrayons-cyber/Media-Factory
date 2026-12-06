-- Add explicit organization type without guessing or reassigning existing memberships.
-- Existing organization rows were created by the Studio-only onboarding path.
alter table public.bridge_organizations
  add column if not exists organization_type text not null default 'studio';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'bridge_organizations_type_check'
      and conrelid = 'public.bridge_organizations'::regclass
  ) then
    alter table public.bridge_organizations
      add constraint bridge_organizations_type_check
      check (organization_type in ('creator', 'studio', 'buyer', 'internal'));
  end if;
end
$$;

create index if not exists bridge_organizations_type_status_idx
  on public.bridge_organizations (organization_type, status);

-- No existing profile, title, organization, or membership is backfilled or reassigned.
