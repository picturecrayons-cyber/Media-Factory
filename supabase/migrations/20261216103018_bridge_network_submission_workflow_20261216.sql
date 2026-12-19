-- Creator + Studio Network Submission workflow (Preview-only additive migration).
-- No Production database is modified by this commit.
-- Fee remains disabled until Super Admin certifies the amount.

alter table public.bridge_story_concept_submissions
  add column if not exists network_submission_status text not null default 'DRAFT',
  add column if not exists submission_reference text,
  add column if not exists fee_amount_minor bigint,
  add column if not exists fee_currency text not null default 'INR',
  add column if not exists payment_verified_at timestamptz,
  add column if not exists receipt_object_key text,
  add column if not exists submitted_at timestamptz,
  add column if not exists withdrawn_at timestamptz;

alter table public.bridge_story_concept_submissions
  drop constraint if exists bridge_story_concept_network_submission_status_check;
alter table public.bridge_story_concept_submissions
  add constraint bridge_story_concept_network_submission_status_check
  check (network_submission_status in (
    'DRAFT','PAYMENT_PENDING','SUBMITTED','UNDER_REVIEW',
    'ACTION_REQUIRED','RESUBMITTED','ACCEPTED_FOR_CONSIDERATION',
    'NOT_SELECTED','WITHDRAWN'
  ));

create unique index if not exists bridge_story_concept_submission_reference_uidx
  on public.bridge_story_concept_submissions(submission_reference)
  where submission_reference is not null;

create table if not exists public.bridge_network_submission_fee_config (
  code text primary key check (code = 'STORY_CONCEPT_NETWORK_SUBMISSION'),
  amount_minor bigint,
  currency text not null default 'INR' check (currency = 'INR'),
  certified boolean not null default false,
  enabled boolean not null default false,
  certified_by text,
  certified_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint bridge_network_fee_positive_when_certified
    check (not certified or (amount_minor is not null and amount_minor > 0 and certified_by is not null and certified_at is not null)),
  constraint bridge_network_fee_disabled_until_certified
    check (enabled = false or certified = true)
);

insert into public.bridge_network_submission_fee_config(code, enabled, certified)
values ('STORY_CONCEPT_NETWORK_SUBMISSION', false, false)
on conflict (code) do nothing;

create table if not exists public.bridge_network_submission_documents (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.bridge_story_concept_submissions(id) on delete restrict,
  owner_user_id text not null references public.bridge_profiles(user_id),
  original_name text not null check (length(btrim(original_name)) between 1 and 240),
  object_key text not null unique,
  content_type text not null check (content_type = 'application/pdf'),
  byte_size bigint not null check (byte_size > 0 and byte_size <= 52428800),
  sha256 text,
  verification_status text not null default 'PENDING'
    check (verification_status in ('PENDING','VERIFIED','REJECTED')),
  reviewed_by text references public.bridge_profiles(user_id),
  reviewed_at timestamptz,
  review_note text check (review_note is null or length(review_note) <= 2000),
  created_at timestamptz not null default now()
);

alter table public.bridge_network_submission_documents
  add column if not exists reviewed_by text references public.bridge_profiles(user_id),
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_note text;

create index if not exists bridge_network_submission_documents_submission_idx
  on public.bridge_network_submission_documents(submission_id, created_at);

create table if not exists public.bridge_network_submission_payments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique references public.bridge_story_concept_submissions(id) on delete restrict,
  owner_user_id text not null references public.bridge_profiles(user_id),
  provider text not null default 'RAZORPAY' check (provider = 'RAZORPAY'),
  provider_order_id text unique,
  provider_payment_id text unique,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  payment_status text not null default 'PENDING'
    check (payment_status in ('PENDING','AUTHORIZED','CAPTURED','FAILED','REFUNDED')),
  signature_verified_at timestamptz,
  captured_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bridge_network_submission_events (
  id bigserial primary key,
  submission_id uuid not null references public.bridge_story_concept_submissions(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id),
  action text not null,
  from_status text,
  to_status text not null,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint bridge_network_submission_event_reason_length
    check (reason is null or length(reason) <= 2000)
);

create index if not exists bridge_network_submission_events_submission_idx
  on public.bridge_network_submission_events(submission_id, created_at desc);

-- Client-side access is owner-scoped and read-only for payment evidence.
-- All writes, admin review actions, and provider verification remain server-only.
alter table public.bridge_network_submission_documents enable row level security;
alter table public.bridge_network_submission_payments enable row level security;
alter table public.bridge_network_submission_events enable row level security;
alter table public.bridge_network_submission_fee_config enable row level security;

drop policy if exists bridge_network_submission_documents_owner_read on public.bridge_network_submission_documents;
create policy bridge_network_submission_documents_owner_read
  on public.bridge_network_submission_documents for select to authenticated
  using (owner_user_id = auth.uid()::text);

drop policy if exists bridge_network_submission_payments_owner_read on public.bridge_network_submission_payments;
create policy bridge_network_submission_payments_owner_read
  on public.bridge_network_submission_payments for select to authenticated
  using (owner_user_id = auth.uid()::text);

drop policy if exists bridge_network_submission_events_owner_read on public.bridge_network_submission_events;
create policy bridge_network_submission_events_owner_read
  on public.bridge_network_submission_events for select to authenticated
  using (exists (
    select 1
    from public.bridge_story_concept_submissions s
    join public.bridge_titles t on t.id = s.title_id
    where s.id = submission_id and t.owner_user_id = auth.uid()::text
  ));

-- Never expose fee configuration or writable records directly to browser roles.
revoke all on public.bridge_network_submission_fee_config from public, anon, authenticated;
revoke insert, update, delete on public.bridge_network_submission_documents from public, anon, authenticated;
revoke insert, update, delete on public.bridge_network_submission_payments from public, anon, authenticated;
revoke insert, update, delete on public.bridge_network_submission_events from public, anon, authenticated;
grant select on public.bridge_network_submission_documents to authenticated;
grant select on public.bridge_network_submission_payments to authenticated;
grant select on public.bridge_network_submission_events to authenticated;
grant all on public.bridge_network_submission_fee_config to service_role;
grant all on public.bridge_network_submission_documents to service_role;
grant all on public.bridge_network_submission_payments to service_role;
grant all on public.bridge_network_submission_events to service_role;
grant usage, select on sequence public.bridge_network_submission_events_id_seq to service_role;

create or replace function public.bridge_reject_network_submission_event_mutation()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Network submission event history is append-only';
end $$;

revoke all on function public.bridge_reject_network_submission_event_mutation() from public, anon, authenticated;
drop trigger if exists bridge_network_submission_events_immutable on public.bridge_network_submission_events;
create trigger bridge_network_submission_events_immutable
before update or delete on public.bridge_network_submission_events
for each row execute function public.bridge_reject_network_submission_event_mutation();

comment on column public.bridge_story_concept_submissions.network_submission_status is
  'Commercial submission lifecycle only; independent of rights, legal, editorial, QC and publication.';
comment on table public.bridge_network_submission_documents is
  'Private OCI PDF metadata. Object keys are never public URLs.';
comment on table public.bridge_network_submission_payments is
  'Razorpay evidence; payment status changes only after server-side signature and capture verification.';
