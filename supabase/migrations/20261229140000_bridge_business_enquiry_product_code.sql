-- Preserve selected catalogue product on public enquiries.
-- Nullable for legacy enquiries and generic business contact messages.
alter table public.bridge_business_enquiries
  add column if not exists product_code text;

create index if not exists bridge_business_enquiries_product_code_created_idx
  on public.bridge_business_enquiries (product_code, created_at desc)
  where product_code is not null;

comment on column public.bridge_business_enquiries.product_code is
  'Optional product code from the Bridge revenue catalogue. Identifies the selected service independently of free-text message content.';
