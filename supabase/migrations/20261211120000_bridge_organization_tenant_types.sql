-- Crayons Bridge four-segment tenant foundation.
-- Additive schema parity: classify organizations without changing memberships,
-- titles, rights, approvals, deals, investments or publication state.
begin;

alter table public.bridge_organizations
  add column if not exists organization_type text;

-- Production currently has one legacy platform-owner organization and no
-- customer organizations. Preserve any existing explicit classifications;
-- classify the legacy StreamVista organization as internal only when the new
-- column has just been introduced / is still NULL. Other legacy organizations
-- remain Studio tenants until an explicit reviewed classification is supplied.
update public.bridge_organizations
set organization_type = case
  when lower(trim(legal_name)) = 'streamvista opc pvt ltd' then 'internal'
  else 'studio'
end
where organization_type is null;

alter table public.bridge_organizations
  alter column organization_type set default 'studio',
  alter column organization_type set not null;

alter table public.bridge_organizations
  drop constraint if exists bridge_organizations_type_check;

alter table public.bridge_organizations
  add constraint bridge_organizations_type_check
  check (organization_type in ('creator', 'studio', 'buyer', 'investor', 'internal'));

create index if not exists bridge_organizations_type_status_idx
  on public.bridge_organizations (organization_type, status);

commit;
