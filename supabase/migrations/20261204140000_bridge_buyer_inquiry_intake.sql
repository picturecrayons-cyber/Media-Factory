-- Authenticated Buyer inquiry intake with explicit contact consent.
-- All access is mediated by server functions; no client table grants are added.
create table if not exists public.bridge_buyer_inquiries (
  id uuid primary key default gen_random_uuid(),
  buyer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  title_id text references public.bridge_titles(id) on delete set null,
  request_type text not null
    check (request_type in ('CATALOGUE_INFORMATION','LICENSING_INTEREST','PRIVATE_SCREENER')),
  contact_name text not null
    check (char_length(btrim(contact_name)) between 2 and 120),
  contact_email text not null
    check (char_length(btrim(contact_email)) between 3 and 254),
  organization_name text
    check (organization_name is null or char_length(btrim(organization_name)) <= 160),
  message text not null
    check (char_length(btrim(message)) between 10 and 3000),
  contact_consent boolean not null
    check (contact_consent = true),
  consent_version text not null,
  consent_at timestamptz not null default now(),
  status text not null default 'NEW'
    check (status in ('NEW','IN_REVIEW','RESPONDED','CLOSED')),
  reviewed_by text references public.bridge_profiles(user_id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bridge_buyer_inquiries_queue_idx
  on public.bridge_buyer_inquiries(status, created_at desc);
create index if not exists bridge_buyer_inquiries_buyer_idx
  on public.bridge_buyer_inquiries(buyer_user_id, created_at desc);
create index if not exists bridge_buyer_inquiries_title_idx
  on public.bridge_buyer_inquiries(title_id, created_at desc)
  where title_id is not null;

alter table public.bridge_buyer_inquiries enable row level security;
revoke all on table public.bridge_buyer_inquiries from public, anon, authenticated;
grant all on table public.bridge_buyer_inquiries to service_role;
drop policy if exists deny_client_access on public.bridge_buyer_inquiries;
create policy deny_client_access
  on public.bridge_buyer_inquiries
  for all to anon, authenticated
  using (false)
  with check (false);

comment on table public.bridge_buyer_inquiries is
  'Private buyer inquiry inbox. All reads/writes are server-mediated; every submission records affirmative contact consent.';
