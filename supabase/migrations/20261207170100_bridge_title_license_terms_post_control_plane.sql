-- Apply title-specific licensing terms after bridge_title_licenses exists.
-- No default split or agreement version is imposed on newly licensed titles.
alter table public.bridge_title_licenses
  alter column revenue_share_percent drop default;

alter table public.bridge_title_licenses
  drop constraint if exists bridge_title_licenses_revenue_share_percent_check;

alter table public.bridge_title_licenses
  add constraint bridge_title_licenses_revenue_share_percent_check
  check (revenue_share_percent >= 1 and revenue_share_percent <= 99);

alter table public.bridge_title_licenses
  alter column term_years type numeric(6,3)
  using term_years::numeric;

alter table public.bridge_title_licenses
  alter column term_years drop default;

alter table public.bridge_title_licenses
  drop constraint if exists bridge_title_licenses_term_years_check;

alter table public.bridge_title_licenses
  add constraint bridge_title_licenses_term_years_check
  check (term_years > 0);

alter table public.bridge_title_licenses
  alter column agreement_version drop default;
