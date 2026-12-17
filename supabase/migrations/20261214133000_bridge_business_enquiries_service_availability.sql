-- Public business enquiries are written only by the trusted server runtime.
create table if not exists public.bridge_business_enquiries (
  id text primary key,
  category text not null check (category in ('PRODUCER','STUDIO','BUYER','DISTRIBUTOR','INVESTOR','OTHER')),
  enquiry_type text not null default 'OTHER',
  contact_name text not null check (length(contact_name) between 2 and 120),
  email text not null check (length(email) <= 254),
  company_name text not null default '',
  phone text,
  country text not null default 'India',
  message text not null check (length(message) between 20 and 3000),
  source text not null default 'bridge_public_website',
  status text not null default 'NEW' check (status in ('NEW','IN_REVIEW','QUALIFIED','CLOSED')),
  submitter_user_id text,
  assigned_to text,
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text
);

alter table public.bridge_business_enquiries
  add column if not exists enquiry_type text not null default 'OTHER';

alter table public.bridge_business_enquiries
  drop constraint if exists bridge_business_enquiries_category_check;
alter table public.bridge_business_enquiries
  add constraint bridge_business_enquiries_category_check
  check (category in ('PRODUCER','STUDIO','BUYER','DISTRIBUTOR','INVESTOR','OTHER'));

alter table public.bridge_business_enquiries
  drop constraint if exists bridge_business_enquiries_enquiry_type_check;

alter table public.bridge_business_enquiries
  add constraint bridge_business_enquiries_enquiry_type_check
  check (enquiry_type in (
    'FILM_SUBMISSION','BUYER_ACCESS','FILM_LICENSING',
    'MEDIA_SERVICES','MEDIA_STORAGE','DISTRIBUTION_PARTNERSHIP','INVESTOR_ACCESS','OTHER'
  ));

create index if not exists bridge_business_enquiries_created_at_idx
  on public.bridge_business_enquiries (created_at desc);
create index if not exists bridge_business_enquiries_email_created_idx
  on public.bridge_business_enquiries (lower(email), created_at desc);
create index if not exists bridge_business_enquiries_status_created_idx
  on public.bridge_business_enquiries (status, created_at desc);

alter table public.bridge_business_enquiries enable row level security;
revoke all on public.bridge_business_enquiries from anon, authenticated;
grant select, insert, update, delete on public.bridge_business_enquiries to service_role;
drop policy if exists deny_anon_authenticated_bridge_business_enquiries on public.bridge_business_enquiries;
create policy deny_anon_authenticated_bridge_business_enquiries
  on public.bridge_business_enquiries for all to anon, authenticated
  using (false) with check (false);

comment on table public.bridge_business_enquiries is
  'Private public-site enquiry intake. Writes and Admin review are performed only by the trusted Bridge server runtime.';
comment on column public.bridge_business_enquiries.enquiry_type is
  'Customer intent category; distinct from the submitter account category.';

alter table public.bridge_service_catalog
  add column if not exists fulfillment_status text not null default 'UNVERIFIED',
  add column if not exists fulfillment_note text not null default '',
  add column if not exists availability_verified_at timestamptz,
  add column if not exists availability_verified_by text;

alter table public.bridge_service_catalog
  drop constraint if exists bridge_service_catalog_fulfillment_status_check;

alter table public.bridge_service_catalog
  add constraint bridge_service_catalog_fulfillment_status_check
  check (fulfillment_status in ('UNVERIFIED','AVAILABLE','LIMITED','PAUSED'));

comment on column public.bridge_service_catalog.fulfillment_status is
  'Operational fulfilment status, separate from catalog active/customer_visible flags. Defaults to UNVERIFIED.';
comment on column public.bridge_service_catalog.availability_verified_at is
  'Timestamp of the most recent explicit Admin verification of fulfilment availability.';
