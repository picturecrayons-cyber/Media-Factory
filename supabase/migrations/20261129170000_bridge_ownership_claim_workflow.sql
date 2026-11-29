-- Private, auditable ownership-claim review workflow.
-- Browser roles never receive direct access to claim review or audit rows.
-- This migration is additive; it does not mutate any title owner or rights grant.

alter table public.bridge_creator_documents
  add column if not exists checksum_sha256 text;

alter table public.bridge_creator_documents
  add column if not exists storage_bucket text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_creator_documents_checksum_sha256_check'
      and conrelid = 'public.bridge_creator_documents'::regclass
  ) then
    alter table public.bridge_creator_documents
      add constraint bridge_creator_documents_checksum_sha256_check
      check (checksum_sha256 is null or checksum_sha256 ~ '^[0-9a-fA-F]{64}$');
  end if;
end
$$;

create table if not exists public.bridge_ownership_claim_reviews (
  id uuid primary key default gen_random_uuid(),
  submission_id text not null references public.bridge_title_owner_submissions(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  decision text not null check (decision in ('APPROVED','ACTION_REQUIRED','REJECTED')),
  note text not null check (length(trim(note)) between 3 and 4000),
  created_at timestamptz not null default now()
);

create index if not exists bridge_ownership_claim_reviews_latest_idx
  on public.bridge_ownership_claim_reviews(submission_id, created_at desc);

create table if not exists public.bridge_ownership_claim_audit (
  id bigint generated always as identity primary key,
  submission_id text not null references public.bridge_title_owner_submissions(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  action text not null check (action in (
    'CLAIM_SUBMITTED','DOCUMENT_UPLOAD_REQUESTED','DOCUMENT_CHECKSUM_VERIFIED',
    'LEGAL_APPROVED','LEGAL_ACTION_REQUIRED','LEGAL_REJECTED'
  )),
  from_state text,
  to_state text,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists bridge_ownership_claim_audit_title_idx
  on public.bridge_ownership_claim_audit(title_id, created_at desc);

create or replace function public.bridge_ownership_claim_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  raise exception 'Ownership claim review and audit records are append-only';
end;
$$;

drop trigger if exists bridge_ownership_claim_reviews_append_only
  on public.bridge_ownership_claim_reviews;
create trigger bridge_ownership_claim_reviews_append_only
  before update or delete on public.bridge_ownership_claim_reviews
  for each row execute function public.bridge_ownership_claim_append_only();

drop trigger if exists bridge_ownership_claim_audit_append_only
  on public.bridge_ownership_claim_audit;
create trigger bridge_ownership_claim_audit_append_only
  before update or delete on public.bridge_ownership_claim_audit
  for each row execute function public.bridge_ownership_claim_append_only();

alter table public.bridge_ownership_claim_reviews enable row level security;
alter table public.bridge_ownership_claim_audit enable row level security;

drop policy if exists deny_browser_access on public.bridge_ownership_claim_reviews;
create policy deny_browser_access on public.bridge_ownership_claim_reviews
  for all to anon, authenticated using (false) with check (false);

drop policy if exists deny_browser_access on public.bridge_ownership_claim_audit;
create policy deny_browser_access on public.bridge_ownership_claim_audit
  for all to anon, authenticated using (false) with check (false);

revoke all on table public.bridge_ownership_claim_reviews from public, anon, authenticated, service_role;
revoke all on table public.bridge_ownership_claim_audit from public, anon, authenticated, service_role;
grant select, insert on table public.bridge_ownership_claim_reviews to service_role;
grant select, insert on table public.bridge_ownership_claim_audit to service_role;
grant usage, select on sequence public.bridge_ownership_claim_audit_id_seq to service_role;

revoke all on function public.bridge_ownership_claim_append_only() from public, anon, authenticated;
grant execute on function public.bridge_ownership_claim_append_only() to service_role;
