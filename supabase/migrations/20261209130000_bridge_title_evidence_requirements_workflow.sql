-- Extend the existing Creator Document Vault and legal-review pipeline for
-- title-specific owner evidence intake. No parallel document vault or storage
-- bucket is introduced; uploads remain in the existing OCI private-object flow.

alter table public.bridge_creator_documents
  add column if not exists checksum_sha256 text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_creator_documents'::regclass
      and conname = 'bridge_creator_documents_checksum_sha256_check'
  ) then
    alter table public.bridge_creator_documents
      add constraint bridge_creator_documents_checksum_sha256_check
      check (checksum_sha256 is null or checksum_sha256 ~ '^[0-9a-f]{64}$');
  end if;
end;
$$;

alter table public.bridge_title_legal_reviewer_assignments
  add column if not exists reviewer_role text not null default 'LEGAL';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_title_legal_reviewer_assignments'::regclass
      and conname = 'bridge_title_legal_reviewer_assignments_reviewer_role_check'
  ) then
    alter table public.bridge_title_legal_reviewer_assignments
      add constraint bridge_title_legal_reviewer_assignments_reviewer_role_check
      check (reviewer_role in ('LEGAL','RIGHTS','QC','DISTRIBUTION'));
  end if;
end;
$$;

create unique index if not exists bridge_title_evidence_active_reviewer_unique
  on public.bridge_title_legal_reviewer_assignments(title_id, reviewer_user_id, reviewer_role)
  where status = 'ACTIVE';

alter table public.bridge_legal_evidence_reviews
  add column if not exists reviewer_role text not null default 'LEGAL';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_legal_evidence_reviews'::regclass
      and conname = 'bridge_legal_evidence_reviews_reviewer_role_check'
  ) then
    alter table public.bridge_legal_evidence_reviews
      add constraint bridge_legal_evidence_reviews_reviewer_role_check
      check (reviewer_role in ('LEGAL','RIGHTS','QC','DISTRIBUTION'));
  end if;
end;
$$;

create table if not exists public.bridge_title_evidence_requirements (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  evidence_key text not null,
  label text not null,
  reviewer_role text not null check (reviewer_role in ('LEGAL','RIGHTS','QC','DISTRIBUTION')),
  status text not null default 'MISSING'
    check (status in ('MISSING','RECEIVED','VERIFIED','REJECTED')),
  latest_document_id text references public.bridge_creator_documents(id) on delete restrict,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(title_id, evidence_key),
  unique(id, title_id)
);

create table if not exists public.bridge_title_evidence_events (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  requirement_id uuid references public.bridge_title_evidence_requirements(id) on delete restrict,
  document_id text references public.bridge_creator_documents(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  event_type text not null check (event_type in (
    'CHECKLIST_INITIALIZED','UPLOAD_REQUESTED','DOCUMENT_RECEIVED','DOCUMENT_VERIFIED','DOCUMENT_REJECTED',
    'REVIEWER_ASSIGNED','REVIEWER_REVOKED'
  )),
  event_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists bridge_title_evidence_requirements_title_status_idx
  on public.bridge_title_evidence_requirements(title_id, reviewer_role, status);
create index if not exists bridge_title_evidence_events_title_created_idx
  on public.bridge_title_evidence_events(title_id, created_at desc);
create index if not exists bridge_legal_evidence_reviews_title_role_created_idx
  on public.bridge_legal_evidence_reviews(title_id, reviewer_role, reviewed_at desc);

alter table public.bridge_title_evidence_requirements enable row level security;
alter table public.bridge_title_evidence_events enable row level security;
revoke all on public.bridge_title_evidence_requirements from public, anon, authenticated;
revoke all on public.bridge_title_evidence_events from public, anon, authenticated;
revoke all on public.bridge_legal_evidence_reviews from public, anon, authenticated;
revoke all on public.bridge_title_legal_reviewer_assignments from public, anon, authenticated;
revoke all on public.bridge_creator_documents from public, anon, authenticated;
revoke all on public.bridge_title_document_links from public, anon, authenticated;
grant all on public.bridge_title_evidence_requirements to service_role;
grant all on public.bridge_title_evidence_events to service_role;
grant select, insert on public.bridge_legal_evidence_reviews to service_role;
grant select, insert, update on public.bridge_title_legal_reviewer_assignments to service_role;
grant select, insert, update on public.bridge_creator_documents to service_role;
grant select, insert on public.bridge_title_document_links to service_role;

create or replace function private.bridge_reject_title_evidence_history_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Title evidence review history is append-only'
    using errcode = '23514';
end;
$$;
revoke all on function private.bridge_reject_title_evidence_history_mutation() from public, anon, authenticated;

drop trigger if exists bridge_legal_evidence_reviews_immutable on public.bridge_legal_evidence_reviews;
create trigger bridge_legal_evidence_reviews_immutable
before update or delete on public.bridge_legal_evidence_reviews
for each row execute function private.bridge_reject_title_evidence_history_mutation();

drop trigger if exists bridge_title_evidence_events_immutable on public.bridge_title_evidence_events;
create trigger bridge_title_evidence_events_immutable
before update or delete on public.bridge_title_evidence_events
for each row execute function private.bridge_reject_title_evidence_history_mutation();
