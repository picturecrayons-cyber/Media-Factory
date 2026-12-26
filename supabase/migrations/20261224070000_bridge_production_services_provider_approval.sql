-- Bridge Production Services provider approval gate.
-- New providers default to PENDING. Existing organisations are not auto-approved.
create table if not exists public.bridge_service_provider_approvals (
  organization_id uuid primary key references public.bridge_organizations(id) on delete restrict,
  status text not null default 'PENDING'
    check (status in ('PENDING','APPROVED','REJECTED','SUSPENDED')),
  requested_by text not null references public.bridge_profiles(user_id) on delete restrict,
  requested_at timestamptz not null default now(),
  reviewed_by text references public.bridge_profiles(user_id) on delete restrict,
  reviewed_at timestamptz,
  review_reason text,
  updated_at timestamptz not null default now(),
  check (
    (status = 'PENDING' and reviewed_by is null and reviewed_at is null)
    or (status <> 'PENDING' and reviewed_by is not null and reviewed_at is not null)
  ),
  check (review_reason is null or length(review_reason) <= 2000)
);
create index if not exists bridge_service_provider_approvals_status_idx
  on public.bridge_service_provider_approvals(status, requested_at desc);
alter table public.bridge_service_provider_approvals enable row level security;
revoke all privileges on table public.bridge_service_provider_approvals from public, anon, authenticated;
grant all privileges on table public.bridge_service_provider_approvals to service_role;
drop policy if exists deny_anon_authenticated_bridge_service_provider_approvals
  on public.bridge_service_provider_approvals;
create policy deny_anon_authenticated_bridge_service_provider_approvals
  on public.bridge_service_provider_approvals for all to anon, authenticated
  using (false) with check (false);
