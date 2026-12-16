create table if not exists public.bridge_business_profiles (
  user_id text primary key references public.bridge_profiles(user_id) on delete cascade,
  business_type text not null check (business_type in ('individual','sole_proprietorship','partnership','llp','private_limited','public_limited','other')),
  display_name text not null check (length(trim(display_name)) between 1 and 160),
  legal_name text,
  pan text,
  gstin text,
  contact_phone text,
  website text,
  address_line1 text,
  address_line2 text,
  city text,
  state text,
  postal_code text,
  country text not null default 'IN',
  invoice_email text,
  verification_status text not null default 'UNVERIFIED' check (verification_status in ('UNVERIFIED','PENDING_REVIEW','VERIFIED','REJECTED')),
  verified_by text references public.bridge_profiles(user_id),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_business_profiles_pan_format check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  constraint bridge_business_profiles_gstin_format check (gstin is null or gstin ~ '^[0-9]{2}[A-Z0-9]{13}$')
);
alter table public.bridge_business_profiles enable row level security;
alter table public.bridge_business_profiles force row level security;
revoke all on public.bridge_business_profiles from public, anon, authenticated;
comment on table public.bridge_business_profiles is
  'Legal/business identity for Bridge customer accounts; read/write only through authenticated server functions, separate from Studio organization membership.';
