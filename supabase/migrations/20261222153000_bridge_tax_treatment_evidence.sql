-- Keep the evidence supporting an Indian tax treatment with each versioned tax rate.
-- Existing rates remain unchanged and inactive/active status is not altered.
alter table public.bridge_tax_rates
  add column if not exists tax_treatment_reference text;

comment on column public.bridge_tax_rates.tax_treatment_reference is
  'Finance/CA source reference supporting this tax treatment; required before activation by the application.';
