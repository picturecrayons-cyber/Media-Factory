-- Persistent Business Development enquiries for Crayons Bridge.
-- Public submissions are accepted only through the server function; no client table access.
create table if not exists public.bridge_business_enquiries (
  id text primary key,
  category text not null check (category in ('PRODUCER','STUDIO','BUYER','DISTRIBUTOR','OTHER')),
  contact_name text not null,
  email text not null,
  company_name text not null default '',
  phone text,
  country text not null default 'India',
  message text not null,
  source text not null default 'bridge_contact',
  status text not null default 'NEW'
    check (status in ('NEW','IN_REVIEW','QUALIFIED','CLOSED')),
  submitter_user_id text,
  assigned_to text,
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text
);
create index if not exists bridge_business_enquiries_queue_idx
  on public.bridge_business_enquiries (status, created_at desc);
create index if not exists bridge_business_enquiries_email_idx
  on public.bridge_business_enquiries (lower(email), created_at desc);
alter table public.bridge_business_enquiries enable row level security;
-- Deliberately no anon/authenticated policies: all access is server-mediated and role-checked.
