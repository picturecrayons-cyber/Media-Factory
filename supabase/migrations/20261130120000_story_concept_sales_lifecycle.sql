-- Crayons Bridge Story & Concept Sales lifecycle.
-- Additive only; apply to isolated Testing after migration reconciliation.

alter table public.bridge_story_concept_submissions
  add column if not exists review_status text not null default 'NOT_STARTED',
  add column if not exists intake_completed_at timestamptz,
  add column if not exists intake_completed_by text,
  add column if not exists sla_clock_started_at timestamptz,
  add column if not exists review_started_at timestamptz,
  add column if not exists review_started_by text,
  add column if not exists review_due_at timestamptz,
  add column if not exists review_paused_at timestamptz,
  add column if not exists review_paused_seconds bigint not null default 0,
  add column if not exists review_completed_at timestamptz,
  add column if not exists outcome_code text,
  add column if not exists outcome_text text,
  add column if not exists outcome_recorded_at timestamptz,
  add column if not exists outcome_recorded_by text,
  add column if not exists refund_requested_at timestamptz;

alter table public.bridge_story_concept_submissions
  add constraint bridge_story_concept_review_status_check
    check (review_status in ('NOT_STARTED','IN_REVIEW','NEEDS_INFO','OUTCOME_RECORDED','CLOSED')),
  add constraint bridge_story_concept_outcome_code_check
    check (outcome_code is null or outcome_code in ('SELECTED','REVISION_REQUESTED','NOT_SELECTED','INCOMPLETE_OR_WITHDRAWN')),
  add constraint bridge_story_concept_review_pause_seconds_check
    check (review_paused_seconds >= 0);

create index if not exists bridge_story_concept_sales_sla_idx
  on public.bridge_story_concept_submissions (review_status, review_due_at)
  where review_due_at is not null;
create index if not exists bridge_story_concept_sales_paid_idx
  on public.bridge_story_concept_submissions (payment_status, paid_at desc);

create table if not exists public.bridge_story_concept_review_events (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.bridge_story_concept_submissions(id) on delete cascade,
  event_type text not null check (event_type in (
    'INTAKE_COMPLETED','REVIEW_STARTED','INFORMATION_REQUESTED','INFORMATION_RECEIVED',
    'OUTCOME_RECORDED','CLOSED','REFUND_REQUESTED','REFUND_CONFIRMED','REFUND_FAILED'
  )),
  actor_user_id text not null,
  customer_message text,
  internal_note text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists bridge_story_concept_review_events_submission_idx
  on public.bridge_story_concept_review_events (submission_id, created_at, id);

create table if not exists public.bridge_story_concept_refunds (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.bridge_story_concept_submissions(id) on delete restrict,
  payment_id text not null references public.bridge_payments(id) on delete restrict,
  user_id text not null,
  provider_refund_id text unique,
  amount_paise bigint not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'REQUESTED'
    check (status in ('REQUESTED','PROCESSING','PROCESSED','FAILED')),
  idempotency_key text not null,
  reason text not null default 'CUSTOMER_REQUEST_BEFORE_REVIEW',
  provider_status text,
  failure_reason text,
  requested_at timestamptz not null default now(),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
create index if not exists bridge_story_concept_refunds_submission_idx
  on public.bridge_story_concept_refunds (submission_id, created_at desc);

alter table public.bridge_story_concept_review_events enable row level security;
alter table public.bridge_story_concept_refunds enable row level security;
revoke all on table public.bridge_story_concept_review_events from public, anon, authenticated;
revoke all on table public.bridge_story_concept_refunds from public, anon, authenticated;
grant all on table public.bridge_story_concept_review_events to postgres, service_role;
grant all on table public.bridge_story_concept_refunds to postgres, service_role;
