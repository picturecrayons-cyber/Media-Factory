-- Title-scoped Distributor Discovery intake. Requests are non-binding and never grant rights.
-- This brings the Testing-only request capability into the canonical migration chain.
create table if not exists public.bridge_distribution_interest_requests (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  owner_account_type text not null check (owner_account_type in ('independent_creator','studio')),
  owner_organization_id uuid references public.bridge_organizations(id) on delete restrict,
  target_platform text not null check (length(target_platform) between 2 and 160),
  territories text[] not null check (cardinality(territories) between 1 and 20),
  languages text[] not null check (cardinality(languages) between 1 and 20),
  exploitation_types text[] not null check (cardinality(exploitation_types) between 1 and 10),
  owner_notes text not null default '' check (length(owner_notes) <= 2000),
  status text not null default 'SUBMITTED'
    check (status in ('SUBMITTED','UNDER_REVIEW','NEEDS_INFORMATION','DISCUSSION','DECLINED','CLOSED')),
  owner_message text,
  owner_response text,
  reviewer_note text,
  submitted_by text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewed_by text references public.bridge_profiles(user_id) on delete restrict,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_distribution_interest_owner_scope check (
    (owner_account_type='independent_creator' and owner_organization_id is null)
    or (owner_account_type='studio' and owner_organization_id is not null)
  )
);
create index if not exists bridge_distribution_interest_owner_idx
  on public.bridge_distribution_interest_requests(owner_user_id,created_at desc);
create index if not exists bridge_distribution_interest_org_idx
  on public.bridge_distribution_interest_requests(owner_organization_id,created_at desc)
  where owner_organization_id is not null;
create index if not exists bridge_distribution_interest_queue_idx
  on public.bridge_distribution_interest_requests(status,created_at);

alter table public.bridge_distribution_interest_requests enable row level security;
alter table public.bridge_distribution_interest_requests force row level security;
drop policy if exists bridge_distribution_interest_requests_deny_browser
  on public.bridge_distribution_interest_requests;
create policy bridge_distribution_interest_requests_deny_browser
  on public.bridge_distribution_interest_requests for all to anon,authenticated
  using (false) with check (false);
revoke all privileges on table public.bridge_distribution_interest_requests from public,anon,authenticated;
grant select,insert,update on table public.bridge_distribution_interest_requests to service_role;
