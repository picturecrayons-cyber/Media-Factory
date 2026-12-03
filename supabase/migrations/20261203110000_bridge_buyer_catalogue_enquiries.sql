-- Buyer catalogue enquiry intake.
-- Proposed schema only: apply to isolated Testing after review; never Production
-- without its separate release approval.

create table if not exists public.bridge_buyer_catalogue_enquiries (
  id uuid primary key default gen_random_uuid(),
  buyer_user_id text not null references public.bridge_profiles(user_id),
  buyer_email text not null,
  contact_name text not null,
  company_name text not null,
  request_type text not null check (request_type in (
    'Private screener',
    'Territory catalogue',
    'Licensing discussion',
    'Airline / broadcaster catalogue'
  )),
  requirements text,
  status text not null default 'NEW' check (status in (
    'NEW', 'IN_REVIEW', 'CONTACTED', 'CLOSED', 'REJECTED'
  )),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bridge_buyer_catalogue_enquiries_owner_created_idx
  on public.bridge_buyer_catalogue_enquiries (buyer_user_id, created_at desc);

alter table public.bridge_buyer_catalogue_enquiries enable row level security;
revoke all on public.bridge_buyer_catalogue_enquiries from anon, authenticated;
comment on table public.bridge_buyer_catalogue_enquiries is
  'Buyer requests for private screeners/catalogues; server-only intake and internal sales follow-up.';
