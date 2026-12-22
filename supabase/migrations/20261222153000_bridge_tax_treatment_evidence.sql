-- Keep service-specific tax treatment and its Finance/CA evidence with each version.
-- Legacy global rows remain untouched and are not used for new quotes.
alter table public.bridge_tax_rates
  add column if not exists service_code text references public.bridge_service_catalog(code),
  add column if not exists tax_treatment_reference text;

comment on column public.bridge_tax_rates.service_code is
  'Service-specific GST/tax treatment. New active tax rates must identify one billable service.';
comment on column public.bridge_tax_rates.tax_treatment_reference is
  'Finance/CA source reference supporting this service-specific tax treatment; required before activation.';
