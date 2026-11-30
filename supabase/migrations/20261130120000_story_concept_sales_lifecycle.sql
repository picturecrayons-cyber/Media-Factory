-- Crayons Bridge Story & Concept Sales lifecycle.
-- Additive only; apply to isolated Testing after migration reconciliation.

-- Bring the production pre-ledger Story/Concept baseline up to the already-used
-- server payment contract. Existing rows remain unpaid until provider verification.
alter table public.bridge_payments
  add column if not exists service_code text,
  add column if not exists subtotal_paise bigint,
  add column if not exists tax_paise bigint,
  add column if not exists pricing_rate_version integer,
  add column if not exists tax_rate_id uuid;

alter table public.bridge_tax_rates
  add column if not exists service_code text;

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'bridge_tax_rates_service_code_fkey') then
    alter table public.bridge_tax_rates
      add constraint bridge_tax_rates_service_code_fkey
      foreign key (service_code) references public.bridge_service_catalog(code) on delete restrict;
  end if;
end
$constraints$;

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'bridge_payments_tax_rate_id_fkey') then
    alter table public.bridge_payments
      add constraint bridge_payments_tax_rate_id_fkey
      foreign key (tax_rate_id) references public.bridge_tax_rates(id) on delete restrict;
  end if;
end
$constraints$;

alter table public.bridge_story_concept_submissions
  add column if not exists payment_id text,
  add column if not exists payment_status text not null default 'PENDING',
  add column if not exists paid_at timestamptz,
  add column if not exists reviewed_by text,
  add column if not exists reviewed_at timestamptz;

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'bridge_story_concept_submissions_payment_id_fkey') then
    alter table public.bridge_story_concept_submissions
      add constraint bridge_story_concept_submissions_payment_id_fkey
      foreign key (payment_id) references public.bridge_payments(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bridge_story_concept_payment_status_chk') then
    alter table public.bridge_story_concept_submissions
      add constraint bridge_story_concept_payment_status_chk
      check (payment_status in ('PENDING','PAID','REFUNDED'));
  end if;
end
$constraints$;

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

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'bridge_story_concept_review_status_check') then
    alter table public.bridge_story_concept_submissions
      add constraint bridge_story_concept_review_status_check
      check (review_status in ('NOT_STARTED','IN_REVIEW','NEEDS_INFO','OUTCOME_RECORDED','CLOSED'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bridge_story_concept_outcome_code_check') then
    alter table public.bridge_story_concept_submissions
      add constraint bridge_story_concept_outcome_code_check
      check (outcome_code is null or outcome_code in ('SELECTED','REVISION_REQUESTED','NOT_SELECTED','INCOMPLETE_OR_WITHDRAWN'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bridge_story_concept_review_pause_seconds_check') then
    alter table public.bridge_story_concept_submissions
      add constraint bridge_story_concept_review_pause_seconds_check
      check (review_paused_seconds >= 0);
  end if;
end
$constraints$;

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

create table if not exists public.bridge_story_concept_holidays (
  holiday_date date primary key,
  holiday_name text not null,
  active boolean not null default true,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.bridge_story_concept_holidays enable row level security;
revoke all on table public.bridge_story_concept_holidays from public, anon, authenticated;
grant all on table public.bridge_story_concept_holidays to postgres, service_role;

alter table public.bridge_story_concept_review_events enable row level security;
alter table public.bridge_story_concept_refunds enable row level security;
revoke all on table public.bridge_story_concept_review_events from public, anon, authenticated;
revoke all on table public.bridge_story_concept_refunds from public, anon, authenticated;
grant all on table public.bridge_story_concept_review_events to postgres, service_role;
grant all on table public.bridge_story_concept_refunds to postgres, service_role;

-- Testing does not yet contain the pre-ledger Bridge notification outbox
-- baseline. Create the exact shared schema required by the webhook and mail
-- dispatcher; browser roles receive no table privileges.
create table if not exists public.bridge_notification_outbox (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  recipient_email text not null,
  subject text not null,
  text_body text not null,
  html_body text,
  status text not null default 'pending'
    check (status in ('pending','sending','sent','failed')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  next_attempt_at timestamptz not null default now(),
  processing_started_at timestamptz,
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'sent') = (sent_at is not null))
);
create index if not exists bridge_notification_outbox_dispatch_idx
  on public.bridge_notification_outbox(status, next_attempt_at, created_at);
alter table public.bridge_notification_outbox enable row level security;
revoke all privileges on table public.bridge_notification_outbox from public, anon, authenticated;
grant all privileges on table public.bridge_notification_outbox to postgres, service_role;
