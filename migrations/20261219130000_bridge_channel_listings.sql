-- Unified submission-to-channels flow (Abijith, 2026-12-19):
-- Creator/Studio -> Super Admin -> Loop (public) / Buyers (private) /
-- Investors (private). Loop publication keeps its existing gated flow;
-- these tables add the two private B2B channels plus access approval
-- and enquiries. Private listings are never public: rows are read only
-- by the trusted Bridge server runtime after server-side role + access
-- checks. Listing a title here makes no rights claim; the UI badge is
-- derived live from VALID grant + legal + QC state.

create table if not exists public.bridge_channel_listings (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  channel text not null check (channel in ('buyer', 'investor')),
  status text not null default 'unlisted' check (status in ('listed', 'unlisted')),
  headline text,
  terms_note text,
  ask_amount_paise bigint check (ask_amount_paise is null or ask_amount_paise >= 0),
  listed_by text,
  listed_at timestamptz,
  unlisted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (title_id, channel)
);

create table if not exists public.bridge_channel_access (
  user_id text not null,
  channel text not null check (channel in ('buyer', 'investor')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note text,
  requested_at timestamptz not null default now(),
  decided_by text,
  decided_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, channel)
);

create table if not exists public.bridge_channel_enquiries (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  channel text not null check (channel in ('buyer', 'investor')),
  enquirer_user_id text not null,
  message text not null check (char_length(message) between 1 and 2000),
  status text not null default 'new' check (status in ('new', 'acknowledged', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bridge_channel_listings_channel_status_idx
  on public.bridge_channel_listings (channel, status, updated_at desc);
create index if not exists bridge_channel_access_status_idx
  on public.bridge_channel_access (channel, status, requested_at desc);
create index if not exists bridge_channel_enquiries_title_idx
  on public.bridge_channel_enquiries (title_id, channel, created_at desc);
create index if not exists bridge_channel_enquiries_status_idx
  on public.bridge_channel_enquiries (status, created_at desc);

alter table public.bridge_channel_listings enable row level security;
alter table public.bridge_channel_access enable row level security;
alter table public.bridge_channel_enquiries enable row level security;
revoke all on public.bridge_channel_listings from public, anon, authenticated;
revoke all on public.bridge_channel_access from public, anon, authenticated;
revoke all on public.bridge_channel_enquiries from public, anon, authenticated;
grant select, insert, update, delete on public.bridge_channel_listings to service_role;
grant select, insert, update, delete on public.bridge_channel_access to service_role;
grant select, insert, update, delete on public.bridge_channel_enquiries to service_role;

drop policy if exists deny_anon_authenticated_bridge_channel_listings on public.bridge_channel_listings;
create policy deny_anon_authenticated_bridge_channel_listings
  on public.bridge_channel_listings for all to anon, authenticated
  using (false) with check (false);
drop policy if exists deny_anon_authenticated_bridge_channel_access on public.bridge_channel_access;
create policy deny_anon_authenticated_bridge_channel_access
  on public.bridge_channel_access for all to anon, authenticated
  using (false) with check (false);
drop policy if exists deny_anon_authenticated_bridge_channel_enquiries on public.bridge_channel_enquiries;
create policy deny_anon_authenticated_bridge_channel_enquiries
  on public.bridge_channel_enquiries for all to anon, authenticated
  using (false) with check (false);

comment on table public.bridge_channel_listings is
  'Super Admin private listings of a title to approved buyers or investors. Loop (public) publication is separate and keeps its existing gates.';
comment on table public.bridge_channel_access is
  'Super Admin approval for a buyer/investor account to see private channel listings.';
comment on table public.bridge_channel_enquiries is
  'Buyer/investor enquiries on private listings; notifies Super Admin and the title owner.';
