-- Testing-only schema parity for the existing Bridge Admin Workstations query.
-- The canonical commercial package fields already exist in Production; this adds
-- the same fields to the isolated Testing project without changing package rows.

alter table public.bridge_destination_packages
  add column if not exists commercial_model text not null default 'REVENUE_SHARE',
  add column if not exists distributor_exclusivity text not null default 'NON_EXCLUSIVE',
  add column if not exists revenue_share_percent numeric(7,4);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_destination_packages'::regclass
      and conname = 'bridge_destination_packages_commercial_model_check'
  ) then
    alter table public.bridge_destination_packages
      add constraint bridge_destination_packages_commercial_model_check
      check (commercial_model in ('REVENUE_SHARE','FIXED_FEE','MINIMUM_GUARANTEE','HYBRID'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_destination_packages'::regclass
      and conname = 'bridge_destination_packages_distributor_exclusivity_check'
  ) then
    alter table public.bridge_destination_packages
      add constraint bridge_destination_packages_distributor_exclusivity_check
      check (distributor_exclusivity in ('NON_EXCLUSIVE','EXCLUSIVE'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_destination_packages'::regclass
      and conname = 'bridge_destination_packages_revenue_share_percent_check'
  ) then
    alter table public.bridge_destination_packages
      add constraint bridge_destination_packages_revenue_share_percent_check
      check (revenue_share_percent is null or (revenue_share_percent >= 0 and revenue_share_percent <= 100));
  end if;
end $$;
