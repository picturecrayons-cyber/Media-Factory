-- Isolated Story / Concept submission fee ledger.
-- Fee policy: INR 99 inclusive of GST. Finished Film remains free.
-- Server-only records; this migration does not change Production until separately approved.

create table if not exists public.bridge_submission_payments (
  id text primary key,
  user_id text not null,
  title_id text,
  concept_submission_id uuid,
  provider text not null default 'razorpay',
  provider_order_id text not null unique,
  provider_payment_id text unique,
  amount_paise integer not null default 9900,
  currency text not null default 'INR',
  gst_inclusive boolean not null default true,
  fee_policy_version text not null default 'story-concept-inr-99-gst-inclusive-v1',
  status text not null default 'created',
  idempotency_key text not null,
  verified_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_submission_payments_amount_chk check (amount_paise = 9900),
  constraint bridge_submission_payments_currency_chk check (currency = 'INR'),
  constraint bridge_submission_payments_status_chk
    check (status in ('created','captured','failed','refunded')),
  constraint bridge_submission_payments_user_idempotency_key
    unique (user_id, idempotency_key),
  constraint bridge_submission_payments_concept_fk
    foreign key (concept_submission_id)
    references public.bridge_story_concept_submissions(id)
    on delete restrict
);

create index if not exists bridge_submission_payments_user_created_idx
  on public.bridge_submission_payments(user_id, created_at desc);
create index if not exists bridge_submission_payments_title_idx
  on public.bridge_submission_payments(title_id);

alter table public.bridge_submission_payments enable row level security;
revoke all on public.bridge_submission_payments from anon, authenticated;
