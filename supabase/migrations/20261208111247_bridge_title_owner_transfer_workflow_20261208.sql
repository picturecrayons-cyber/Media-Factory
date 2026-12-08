-- Fail-closed Bridge title-record ownership transfer workflow.
-- This changes only the title workspace custodian association after independent Legal approval.
-- It never changes copyright, exploitation rights, rights grants, QC, publication, or payment state.

create table if not exists public.bridge_title_owner_transfer_holds (
  title_id text primary key references public.bridge_titles(id) on delete restrict,
  hold_code text not null,
  reason text not null,
  created_at timestamptz not null default now(),
  created_by text not null default 'system',
  released_at timestamptz,
  released_by text,
  release_reason text,
  constraint bridge_title_owner_transfer_holds_release_check check (
    (released_at is null and released_by is null and release_reason is null)
    or
    (released_at is not null and released_by is not null and length(trim(release_reason)) >= 8)
  )
);

-- Known unresolved chain-of-title conflict: this record cannot be transferred
-- until a separate, evidence-backed legal reconciliation is completed.
-- Apply the title-specific hold only when this title exists in the current database.
-- Recovered migration replay may use a reduced title fixture; the application policy
-- independently blocks this immutable title ID even when the hold row is absent.
insert into public.bridge_title_owner_transfer_holds(title_id, hold_code, reason)
select
  '858f0ec5a11bc9acd2e9c20266541a3a',
  'MALAYALAKKARA_CHAIN_OF_TITLE_UNRESOLVED',
  'Known competing/legacy ownership claim requires independent chain-of-title reconciliation before any title-record custodian transfer.'
where exists (
  select 1 from public.bridge_titles
  where id = '858f0ec5a11bc9acd2e9c20266541a3a'
)
on conflict (title_id) do nothing;

create table if not exists public.bridge_title_owner_transfer_requests (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  source_owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  source_owner_account_type text not null check (source_owner_account_type in ('studio','independent_creator')),
  source_owner_organization_id uuid,
  destination_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  requested_by text not null references public.bridge_profiles(user_id) on delete restrict,
  evidence_document_ids uuid[] not null check (cardinality(evidence_document_ids) > 0),
  source_title_updated_at timestamptz not null,
  status text not null default 'PENDING_LEGAL_REVIEW'
    check (status in ('PENDING_LEGAL_REVIEW','APPROVED','REJECTED','EXECUTED','BLOCKED','CANCELLED')),
  legal_reviewer_user_id text references public.bridge_profiles(user_id) on delete restrict,
  legal_decision text check (legal_decision is null or legal_decision in ('APPROVE','REJECT')),
  legal_reason text,
  legal_reviewed_at timestamptz,
  executed_by text references public.bridge_profiles(user_id) on delete restrict,
  executed_at timestamptz,
  block_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_title_owner_transfer_legal_decision_check check (
    (legal_decision is null and legal_reviewer_user_id is null and legal_reviewed_at is null)
    or
    (legal_decision is not null and legal_reviewer_user_id is not null and legal_reviewed_at is not null and length(trim(legal_reason)) >= 8)
  ),
  constraint bridge_title_owner_transfer_execution_check check (
    (status <> 'EXECUTED' and executed_by is null and executed_at is null)
    or
    (status = 'EXECUTED' and executed_by is not null and executed_at is not null)
  )
);

create unique index if not exists bridge_title_owner_transfer_one_open_per_title
  on public.bridge_title_owner_transfer_requests(title_id)
  where status in ('PENDING_LEGAL_REVIEW','APPROVED');

create index if not exists bridge_title_owner_transfer_source_idx
  on public.bridge_title_owner_transfer_requests(source_owner_user_id, created_at desc);
create index if not exists bridge_title_owner_transfer_destination_idx
  on public.bridge_title_owner_transfer_requests(destination_user_id, created_at desc);

create table if not exists public.bridge_title_owner_transfer_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.bridge_title_owner_transfer_requests(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  event_type text not null check (event_type in ('REQUESTED','LEGAL_APPROVED','LEGAL_REJECTED','BLOCKED','EXECUTED','CANCELLED')),
  reason text not null,
  before_state jsonb not null default '{}'::jsonb,
  after_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists bridge_title_owner_transfer_events_request_idx
  on public.bridge_title_owner_transfer_events(request_id, created_at);

alter table public.bridge_title_owner_transfer_holds enable row level security;
alter table public.bridge_title_owner_transfer_requests enable row level security;
alter table public.bridge_title_owner_transfer_events enable row level security;

revoke all on public.bridge_title_owner_transfer_holds from public, anon, authenticated;
revoke all on public.bridge_title_owner_transfer_requests from public, anon, authenticated;
revoke all on public.bridge_title_owner_transfer_events from public, anon, authenticated;
grant all on public.bridge_title_owner_transfer_holds to postgres, service_role;
grant all on public.bridge_title_owner_transfer_requests to postgres, service_role;
grant all on public.bridge_title_owner_transfer_events to postgres, service_role;
