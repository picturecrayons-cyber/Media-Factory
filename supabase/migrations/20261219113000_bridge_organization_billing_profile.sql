-- Organisation / billing profile for Creator, Studio and cinema-owner
-- accounts (Abijith, 2026-12-19): the banner / production house /
-- proprietorship / company behind an account — legal identity for licence
-- agreements, GST/address for invoices and revenue statements, PAN + bank
-- for revenue payout, and KYC documents verified by Super Admin.
--
-- Idempotent and additive. Server-runtime only: RLS enabled, no anon or
-- authenticated policies, so PAN / bank / ID documents are never reachable
-- through the browser Data API. The app masks PAN/GSTIN/bank/UPI in every
-- response and audit record.
--
-- NOTE: production migration apply is a separate, approved step (manual /
-- free-route). Applying this file is required before the Account page
-- organisation section can save; the UI fails closed with a clear message
-- until then.

create table if not exists public.bridge_organization_profiles (
  user_id text primary key references public.bridge_profiles(user_id) on delete cascade,
  organization_id uuid references public.bridge_organizations(id) on delete set null,
  banner_name text,
  entity_type text check (entity_type is null or entity_type in (
    'individual','proprietorship','partnership','llp','private_limited',
    'public_limited','trust','society','other'
  )),
  legal_name text,
  signatory_name text,
  signatory_role text,
  registered_address text,
  state text,
  pin_code text check (pin_code is null or pin_code ~ '^[1-9][0-9]{5}$'),
  phone text,
  billing_email text,
  gst_registered boolean not null default false,
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  pan text check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  registration_number text,
  payout_account_holder text,
  payout_account_number text check (payout_account_number is null or payout_account_number ~ '^[0-9]{6,20}$'),
  payout_ifsc text check (payout_ifsc is null or payout_ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  payout_bank_name text,
  payout_branch text,
  payout_upi text,
  payout_updated_at timestamptz,
  payout_updated_by text references public.bridge_profiles(user_id) on delete set null,
  verification_status text not null default 'not_submitted'
    check (verification_status in ('not_submitted','pending','verified','rejected')),
  verified_by text references public.bridge_profiles(user_id) on delete set null,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_organization_profiles_gstin_when_registered
    check (not gst_registered or gstin is not null)
);

create index if not exists bridge_organization_profiles_verification_idx
  on public.bridge_organization_profiles (verification_status, updated_at desc);
create index if not exists bridge_organization_profiles_organization_idx
  on public.bridge_organization_profiles (organization_id)
  where organization_id is not null;

create table if not exists public.bridge_organization_documents (
  id text primary key,
  user_id text not null references public.bridge_profiles(user_id) on delete cascade,
  document_type text not null check (document_type in (
    'GST_CERTIFICATE','PAN_CARD','INCORPORATION_OR_REGISTRATION',
    'SIGNATORY_ID','CANCELLED_CHEQUE','OTHER'
  )),
  file_name text not null,
  content_type text not null check (content_type in (
    'application/pdf','image/jpeg','image/png','image/webp'
  )),
  byte_size bigint check (byte_size is null or (byte_size > 0 and byte_size <= 10485760)),
  storage_key text not null unique,
  status text not null default 'PENDING_UPLOAD'
    check (status in ('PENDING_UPLOAD','PENDING_REVIEW','VERIFIED','REJECTED')),
  review_note text,
  reviewed_by text references public.bridge_profiles(user_id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bridge_organization_documents_user_idx
  on public.bridge_organization_documents (user_id, created_at desc);
create index if not exists bridge_organization_documents_queue_idx
  on public.bridge_organization_documents (status, created_at)
  where status = 'PENDING_REVIEW';

alter table public.bridge_organization_profiles enable row level security;
alter table public.bridge_organization_documents enable row level security;
revoke all on public.bridge_organization_profiles from public, anon, authenticated;
revoke all on public.bridge_organization_documents from public, anon, authenticated;
grant select, insert, update, delete on public.bridge_organization_profiles to service_role;
grant select, insert, update, delete on public.bridge_organization_documents to service_role;
drop policy if exists deny_anon_authenticated_bridge_organization_profiles
  on public.bridge_organization_profiles;
create policy deny_anon_authenticated_bridge_organization_profiles
  on public.bridge_organization_profiles for all to anon, authenticated
  using (false) with check (false);
drop policy if exists deny_anon_authenticated_bridge_organization_documents
  on public.bridge_organization_documents;
create policy deny_anon_authenticated_bridge_organization_documents
  on public.bridge_organization_documents for all to anon, authenticated
  using (false) with check (false);

comment on table public.bridge_organization_profiles is
  'Legal/billing/payout identity of the organisation behind a Bridge account. Server-runtime only; PAN/bank masked in all responses and audit records.';
comment on table public.bridge_organization_documents is
  'Private KYC documents (GST/PAN/registration/signatory ID/bank proof) verified by Super Admin. Server-runtime only; signed download for owner and Super Admin only.';
