-- Business & Earnings backend foundation.
-- Server-only data plane: all browser roles access through authenticated Bridge server functions.
-- No client-side RLS policies are added; service-role grants are intentionally narrow.

create table if not exists public.bridge_business_interest_events (
  id uuid primary key default gen_random_uuid(),
  title_id text references public.bridge_titles(id) on delete restrict,
  concept_submission_id uuid references public.bridge_story_concept_submissions(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  actor_account_type text not null check (actor_account_type in ('buyer','investor')),
  organization_id uuid references public.bridge_organizations(id) on delete restrict,
  interest_level text not null check (interest_level in ('INTERESTED','REQUESTED_MATERIALS','PASSED')),
  notes text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  check (title_id is not null or concept_submission_id is not null),
  check (length(coalesce(notes,'')) <= 2000)
);
create index if not exists bridge_business_interest_title_created_idx
  on public.bridge_business_interest_events(title_id, created_at desc);
create index if not exists bridge_business_interest_concept_created_idx
  on public.bridge_business_interest_events(concept_submission_id, created_at desc);
create index if not exists bridge_business_interest_actor_created_idx
  on public.bridge_business_interest_events(actor_user_id, created_at desc);

create table if not exists public.bridge_licensing_deal_verifications (
  id uuid primary key default gen_random_uuid(),
  rights_grant_id uuid not null references public.bridge_rights_grants(id) on delete restrict,
  evidence_document_id text not null,
  evidence_sha256 text,
  verified_by text not null references public.bridge_profiles(user_id) on delete restrict,
  verified_at timestamptz not null default now(),
  unique(rights_grant_id),
  check (length(btrim(evidence_document_id)) between 4 and 500),
  check (evidence_sha256 is null or evidence_sha256 ~ '^[a-fA-F0-9]{64}$')
);

create table if not exists public.bridge_payout_beneficiaries (
  id uuid primary key default gen_random_uuid(),
  beneficiary_type text not null check (beneficiary_type in ('CREATOR','STUDIO')),
  beneficiary_user_id text references public.bridge_profiles(user_id) on delete restrict,
  organization_id uuid references public.bridge_organizations(id) on delete restrict,
  provider text not null check (provider in ('RAZORPAY','MANUAL')),
  provider_account_reference text not null,
  verification_status text not null default 'PENDING'
    check (verification_status in ('PENDING','VERIFIED','REJECTED','SUSPENDED')),
  verified_by text references public.bridge_profiles(user_id) on delete restrict,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (beneficiary_type='CREATOR' and beneficiary_user_id is not null and organization_id is null)
    or
    (beneficiary_type='STUDIO' and organization_id is not null and beneficiary_user_id is null)
  ),
  check ((verification_status='VERIFIED') = (verified_at is not null and verified_by is not null))
);
create unique index if not exists bridge_payout_beneficiary_creator_uidx
  on public.bridge_payout_beneficiaries(beneficiary_user_id)
  where beneficiary_type='CREATOR';
create unique index if not exists bridge_payout_beneficiary_studio_uidx
  on public.bridge_payout_beneficiaries(organization_id)
  where beneficiary_type='STUDIO';

create table if not exists public.bridge_payout_requests (
  id uuid primary key default gen_random_uuid(),
  beneficiary_id uuid not null references public.bridge_payout_beneficiaries(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency='INR'),
  status text not null default 'PENDING_APPROVAL'
    check (status in ('PENDING_APPROVAL','APPROVED','PAID','FAILED','REJECTED','CANCELLED')),
  idempotency_key text not null unique,
  payable_snapshot jsonb not null,
  requested_by text not null references public.bridge_profiles(user_id) on delete restrict,
  approved_by text references public.bridge_profiles(user_id) on delete restrict,
  approved_at timestamptz,
  provider_payout_reference text,
  paid_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('APPROVED','PAID')) = (approved_by is not null and approved_at is not null)),
  check ((status='PAID') = (paid_at is not null))
);
create index if not exists bridge_payout_requests_beneficiary_created_idx
  on public.bridge_payout_requests(beneficiary_id, created_at desc);

create table if not exists public.bridge_payout_events (
  id uuid primary key default gen_random_uuid(),
  payout_request_id uuid not null references public.bridge_payout_requests(id) on delete restrict,
  event_type text not null check (event_type in ('REQUESTED','APPROVED','REJECTED','PAID','FAILED','CANCELLED')),
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists bridge_payout_events_request_created_idx
  on public.bridge_payout_events(payout_request_id, created_at);

-- Server-only access. No anon/authenticated direct table grants.
alter table public.bridge_business_interest_events enable row level security;
alter table public.bridge_licensing_deal_verifications enable row level security;
alter table public.bridge_payout_beneficiaries enable row level security;
alter table public.bridge_payout_requests enable row level security;
alter table public.bridge_payout_events enable row level security;

revoke all on public.bridge_business_interest_events, public.bridge_licensing_deal_verifications,
  public.bridge_payout_beneficiaries, public.bridge_payout_requests, public.bridge_payout_events
from anon, authenticated;
grant select, insert on public.bridge_business_interest_events to service_role;
grant select, insert on public.bridge_licensing_deal_verifications to service_role;
grant select, insert, update on public.bridge_payout_beneficiaries to service_role;
grant select, insert, update on public.bridge_payout_requests to service_role;
grant select, insert on public.bridge_payout_events to service_role;

create or replace function public.bridge_reject_business_earnings_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'append-only business/earnings record';
end;
$$;

drop trigger if exists bridge_business_interest_events_immutable on public.bridge_business_interest_events;
create trigger bridge_business_interest_events_immutable
before update or delete on public.bridge_business_interest_events
for each row execute function public.bridge_reject_business_earnings_mutation();

drop trigger if exists bridge_licensing_deal_verifications_immutable on public.bridge_licensing_deal_verifications;
create trigger bridge_licensing_deal_verifications_immutable
before update or delete on public.bridge_licensing_deal_verifications
for each row execute function public.bridge_reject_business_earnings_mutation();

drop trigger if exists bridge_payout_events_immutable on public.bridge_payout_events;
create trigger bridge_payout_events_immutable
before update or delete on public.bridge_payout_events
for each row execute function public.bridge_reject_business_earnings_mutation();

revoke all on function public.bridge_reject_business_earnings_mutation() from public, anon, authenticated;
grant execute on function public.bridge_reject_business_earnings_mutation() to service_role;
