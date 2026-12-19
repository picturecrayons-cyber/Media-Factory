-- Paid Story / Concept submission credits for independent creator accounts.
-- Studio accounts keep their existing unpaid access. One captured Razorpay
-- payment (bridge_payments.purpose = 'story_concept_submission') grants
-- exactly one credit; the unique payment_id makes grant idempotent across
-- checkout verification retries and webhook replays. Credits are written
-- and consumed only by the trusted Bridge server runtime.

create table if not exists public.bridge_story_concept_credits (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  payment_id text not null unique references public.bridge_payments(id) on delete restrict,
  status text not null default 'available'
    check (status in ('available', 'consumed', 'refunded')),
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  consumed_title_id text references public.bridge_titles(id) on delete set null,
  consumed_concept_id uuid references public.bridge_story_concept_submissions(id) on delete set null,
  created_at timestamptz not null default now(),
  consumed_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists bridge_story_concept_credits_user_status_idx
  on public.bridge_story_concept_credits (user_id, status, created_at);
create index if not exists bridge_story_concept_credits_consumed_concept_idx
  on public.bridge_story_concept_credits (consumed_concept_id);

alter table public.bridge_story_concept_credits enable row level security;
revoke all on public.bridge_story_concept_credits from public, anon, authenticated;
grant select, insert, update, delete on public.bridge_story_concept_credits to service_role;
drop policy if exists deny_anon_authenticated_bridge_story_concept_credits
  on public.bridge_story_concept_credits;
create policy deny_anon_authenticated_bridge_story_concept_credits
  on public.bridge_story_concept_credits for all to anon, authenticated
  using (false) with check (false);

comment on table public.bridge_story_concept_credits is
  'One paid Story/Concept submission credit per captured creator payment. Server-runtime only; no direct client access.';

-- Link a submission back to the credit/payment that paid for it (creator
-- path) so Super Admin can see payment + credit + submission together for
-- support/refund decisions. Null for Studio/internal submissions.
alter table public.bridge_story_concept_submissions
  add column if not exists credit_id uuid
    references public.bridge_story_concept_credits(id) on delete set null,
  add column if not exists payment_id text
    references public.bridge_payments(id) on delete set null,
  add column if not exists submission_source text
    check (submission_source is null or submission_source in ('studio', 'creator_paid', 'internal'));
