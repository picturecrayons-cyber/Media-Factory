-- Buyer Network organization classification and screening-request intake.
-- Additive, server-mediated schema. No existing buyer, title, rights or payment rows are changed.

begin;

alter table public.bridge_organizations
  add column if not exists organization_type text not null default 'studio';

do $organization_type_constraint$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.bridge_organizations'::regclass
      and conname = 'bridge_organizations_type_check'
  ) then
    alter table public.bridge_organizations
      add constraint bridge_organizations_type_check
      check (organization_type in ('creator', 'studio', 'buyer', 'internal'));
  end if;
end
$organization_type_constraint$;

create table if not exists public.bridge_buyer_screening_requests (
  id uuid primary key default gen_random_uuid(),
  buyer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  buyer_organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  request_note text,
  status text not null default 'REQUESTED'
    check (status in ('REQUESTED', 'APPROVED', 'DECLINED', 'CANCELLED', 'EXPIRED')),
  idempotency_key text not null,
  requested_at timestamptz not null default now(),
  reviewed_by text references public.bridge_profiles(user_id) on delete restrict,
  reviewed_at timestamptz,
  review_note text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_buyer_screening_request_note_check
    check (request_note is null or length(request_note) <= 2000),
  constraint bridge_buyer_screening_review_note_check
    check (review_note is null or length(review_note) <= 2000),
  constraint bridge_buyer_screening_idempotency_check
    check (length(trim(idempotency_key)) between 8 and 80),
  constraint bridge_buyer_screening_review_pair_check
    check ((reviewed_by is null) = (reviewed_at is null)),
  constraint bridge_buyer_screening_buyer_idempotency_unique
    unique (buyer_user_id, idempotency_key)
);

create unique index if not exists bridge_buyer_screening_one_pending_per_title_uidx
  on public.bridge_buyer_screening_requests(buyer_user_id, title_id)
  where status = 'REQUESTED';

create index if not exists bridge_buyer_screening_status_requested_idx
  on public.bridge_buyer_screening_requests(status, requested_at desc);
create index if not exists bridge_buyer_screening_buyer_requested_idx
  on public.bridge_buyer_screening_requests(buyer_user_id, requested_at desc);
create index if not exists bridge_buyer_screening_title_status_idx
  on public.bridge_buyer_screening_requests(title_id, status);

alter table public.bridge_buyer_screening_requests enable row level security;
alter table public.bridge_buyer_screening_requests force row level security;
revoke all privileges on table public.bridge_buyer_screening_requests from public, anon, authenticated;
grant all privileges on table public.bridge_buyer_screening_requests to postgres, service_role;

do $screening_security$
begin
  if not exists (
    select 1
    from pg_policy
    where polrelid = 'public.bridge_buyer_screening_requests'::regclass
      and polname = 'deny_browser_access'
  ) then
    create policy deny_browser_access
      on public.bridge_buyer_screening_requests
      for all to anon, authenticated
      using (false) with check (false);
  end if;
end
$screening_security$;

comment on table public.bridge_buyer_screening_requests is
  'Buyer requests for time-limited screening review. Decisions are audited and do not create licensing rights or entitlements.';

commit;
