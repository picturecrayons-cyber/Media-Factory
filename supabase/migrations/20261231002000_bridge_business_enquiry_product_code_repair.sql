-- Repair migration for Bridge Business Enquiries product selection.
-- The original product_code migration exists in source control but is absent
-- from the observed Production migration history. Keep this repair idempotent
-- so it is safe if the original migration is applied later as well.
alter table public.bridge_business_enquiries
  add column if not exists product_code text;

create index if not exists bridge_business_enquiries_product_code_created_idx
  on public.bridge_business_enquiries (product_code, created_at desc)
  where product_code is not null;

comment on column public.bridge_business_enquiries.product_code is
  'Optional product code from the Bridge revenue catalogue. Identifies the selected service independently of free-text message content.';
