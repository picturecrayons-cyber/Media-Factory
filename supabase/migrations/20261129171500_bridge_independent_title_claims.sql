-- Independent title-owner claims: separate aggregate, evidence vault, review history and audit events.
-- Testing/Preview only. Claims never mutate title ownership or rights grants.
create table if not exists public.bridge_independent_title_claims (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  claimant_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  claimant_account_type text not null check (claimant_account_type in ('independent_creator','studio')),
  claimant_organization_id uuid references public.bridge_organizations(id) on delete restrict,
  claimed_relationship text not null check (claimed_relationship in ('RIGHTSHOLDER','AUTHORIZED_REPRESENTATIVE','PRODUCER','SUCCESSOR','OTHER')),
  claimed_rights_scope jsonb not null default '{}'::jsonb check (jsonb_typeof(claimed_rights_scope)='object'),
  status text not null default 'PENDING' check (status in ('PENDING','UNDER_REVIEW','NEEDS_INFORMATION','REJECTED','APPROVED')),
  reviewer_user_id text references public.bridge_profiles(user_id) on delete restrict,
  reviewer_notes text,
  decision_reason text,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((claimant_account_type='independent_creator' and claimant_organization_id is null)
    or (claimant_account_type='studio' and claimant_organization_id is not null))
);
-- No unique(title_id): competing claims must be independently reviewable.
create index if not exists bridge_independent_title_claims_claimant_idx on public.bridge_independent_title_claims(claimant_user_id,submitted_at desc);
create index if not exists bridge_independent_title_claims_title_idx on public.bridge_independent_title_claims(title_id,submitted_at desc);
create index if not exists bridge_independent_title_claims_review_queue_idx on public.bridge_independent_title_claims(status,submitted_at asc);

create table if not exists public.bridge_independent_title_claim_evidence (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.bridge_independent_title_claims(id) on delete restrict,
  uploaded_by text not null references public.bridge_profiles(user_id) on delete restrict,
  category text not null check (category in ('AGREEMENT','RIGHTS_CERTIFICATE','IDENTITY_AUTHORITY','PAYMENT_RECORD','CORRESPONDENCE','OTHER')),
  original_file_name text not null check (length(original_file_name) between 1 and 180),
  object_key text not null unique,
  storage_bucket text not null,
  content_type text not null check (content_type in ('application/pdf','image/jpeg','image/png')),
  expected_byte_size bigint not null check (expected_byte_size between 1 and 26214400),
  verified_byte_size bigint,
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-fA-F]{64}$'),
  verification_status text not null default 'UPLOAD_PENDING' check (verification_status in ('UPLOAD_PENDING','VERIFIED','REJECTED')),
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  check (verified_byte_size is null or verified_byte_size between 1 and 26214400),
  check ((verification_status='VERIFIED' and verified_byte_size is not null and sha256 is not null and verified_at is not null)
    or verification_status<>'VERIFIED')
);
create index if not exists bridge_independent_title_claim_evidence_claim_idx on public.bridge_independent_title_claim_evidence(claim_id,created_at asc);

create table if not exists public.bridge_independent_title_claim_reviews (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.bridge_independent_title_claims(id) on delete restrict,
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  decision text not null check (decision in ('UNDER_REVIEW','NEEDS_INFORMATION','REJECTED','APPROVED')),
  reviewer_notes text,
  decision_reason text not null check (length(trim(decision_reason)) between 3 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists bridge_independent_title_claim_reviews_claim_idx on public.bridge_independent_title_claim_reviews(claim_id,created_at asc);

create table if not exists public.bridge_independent_title_claim_events (
  id bigserial primary key,
  claim_id uuid not null references public.bridge_independent_title_claims(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  event_type text not null check (event_type in ('CLAIM_SUBMITTED','EVIDENCE_UPLOAD_INTENT','EVIDENCE_VERIFIED','REVIEWER_ASSIGNED','LEGAL_DECISION','ADMIN_CORRECTION')),
  event_metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(event_metadata)='object'),
  created_at timestamptz not null default now()
);
create index if not exists bridge_independent_title_claim_events_claim_idx on public.bridge_independent_title_claim_events(claim_id,created_at asc);

create or replace function public.bridge_independent_title_claim_append_only()
returns trigger language plpgsql set search_path = pg_catalog
as $$ begin raise exception 'Independent title claim reviews and events are append-only'; end; $$;
drop trigger if exists bridge_independent_title_claim_reviews_append_only on public.bridge_independent_title_claim_reviews;
create trigger bridge_independent_title_claim_reviews_append_only before update or delete
  on public.bridge_independent_title_claim_reviews for each row execute function public.bridge_independent_title_claim_append_only();
drop trigger if exists bridge_independent_title_claim_events_append_only on public.bridge_independent_title_claim_events;
create trigger bridge_independent_title_claim_events_append_only before update or delete
  on public.bridge_independent_title_claim_events for each row execute function public.bridge_independent_title_claim_append_only();

alter table public.bridge_independent_title_claims enable row level security;
alter table public.bridge_independent_title_claim_evidence enable row level security;
alter table public.bridge_independent_title_claim_reviews enable row level security;
alter table public.bridge_independent_title_claim_events enable row level security;
do $$
declare table_name text;
begin
  foreach table_name in array array[
    'bridge_independent_title_claims','bridge_independent_title_claim_evidence',
    'bridge_independent_title_claim_reviews','bridge_independent_title_claim_events'
  ] loop
    execute format('drop policy if exists deny_browser_access on public.%I',table_name);
    execute format('create policy deny_browser_access on public.%I for all to anon, authenticated using (false) with check (false)',table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role',table_name);
  end loop;
end
$$;
grant select,insert,update on public.bridge_independent_title_claims to service_role;
grant select,insert,update on public.bridge_independent_title_claim_evidence to service_role;
grant select,insert on public.bridge_independent_title_claim_reviews to service_role;
grant select,insert on public.bridge_independent_title_claim_events to service_role;
revoke all on sequence public.bridge_independent_title_claim_events_id_seq from public, anon, authenticated, service_role;
grant usage,select on sequence public.bridge_independent_title_claim_events_id_seq to service_role;
revoke all on function public.bridge_independent_title_claim_append_only() from public, anon, authenticated;
grant execute on function public.bridge_independent_title_claim_append_only() to service_role;
