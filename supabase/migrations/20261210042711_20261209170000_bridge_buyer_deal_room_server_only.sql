-- Source-control parity and server-only access for the existing Bridge Buyer Deal Room.
-- Production already contains bridge_deals; create-if-absent supports clean Testing replay.
-- Buyer requests and negotiation are non-binding and never grant rights or entitlements.

create table if not exists public.bridge_deals (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  buyer_id text not null references public.bridge_profiles(user_id) on delete restrict,
  status text not null default 'REQUESTED'
    check (status in ('REQUESTED','IN_REVIEW','NEGOTIATING','TERMS_AGREED','PAYMENT_PENDING','PAID','LICENSE_ACTIVE','REJECTED')),
  territories text[] not null default '{}',
  media_rights text[] not null default '{}',
  languages text[] not null default '{}',
  window_start date,
  window_end date,
  is_exclusive boolean default false,
  license_fee numeric not null default 0,
  currency text default 'INR',
  deal_terms jsonb default '{}'::jsonb,
  created_at timestamptz default timezone('utc'::text, now()),
  updated_at timestamptz default timezone('utc'::text, now())
);

create index if not exists bridge_deals_buyer_created_idx
  on public.bridge_deals(buyer_id, created_at desc);
create index if not exists bridge_deals_title_status_idx
  on public.bridge_deals(title_id, status, updated_at desc);

alter table public.bridge_deals enable row level security;
alter table public.bridge_deals force row level security;

drop policy if exists buyer_deal_isolation on public.bridge_deals;
drop policy if exists bridge_deals_deny_browser on public.bridge_deals;
create policy bridge_deals_deny_browser
  on public.bridge_deals for all to anon, authenticated
  using (false) with check (false);

revoke all privileges on table public.bridge_deals from public, anon, authenticated;
grant all privileges on table public.bridge_deals to service_role;
