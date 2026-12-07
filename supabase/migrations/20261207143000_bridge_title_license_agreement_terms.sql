-- Compatibility guard: on a clean replay this timestamp precedes creation of
-- bridge_title_licenses. Apply the terms change in the forward migration after
-- the control-plane table exists. On databases where the table already exists,
-- retain the historical migration's intended effect.
do $migration$
begin
  if to_regclass('public.bridge_title_licenses') is not null then
    execute 'alter table public.bridge_title_licenses alter column revenue_share_percent drop default';
    execute 'alter table public.bridge_title_licenses drop constraint if exists bridge_title_licenses_revenue_share_percent_check';
    execute 'alter table public.bridge_title_licenses add constraint bridge_title_licenses_revenue_share_percent_check check (revenue_share_percent >= 1 and revenue_share_percent <= 99)';
    execute 'alter table public.bridge_title_licenses alter column term_years type numeric(6,3) using term_years::numeric';
    execute 'alter table public.bridge_title_licenses alter column term_years drop default';
    execute 'alter table public.bridge_title_licenses drop constraint if exists bridge_title_licenses_term_years_check';
    execute 'alter table public.bridge_title_licenses add constraint bridge_title_licenses_term_years_check check (term_years > 0)';
    execute 'alter table public.bridge_title_licenses alter column agreement_version drop default';
  end if;
end
$migration$;
