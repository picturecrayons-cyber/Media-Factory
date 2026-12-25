-- Recovered vault source provenance:
-- Origin: PR #962 branch production/claim-evidence-legal-hardening
-- Source commit: 9be19fb443ad776fa0b56fa27a160755dc61e2da
-- Original source path: supabase/migrations/20261129200000_bridge_legal_evidence_vault.sql
-- Testing migration ledger version: 20261129205417_bridge_legal_evidence_vault
-- Restored under the ledger version prefix; the SQL body is preserved from the
-- originating source. Tables, constraints, RLS grants and trigger definitions
-- were compared with the read-only Testing catalog. No migration was executed.
-- Private, server-mediated legal evidence vault. No browser role receives table privileges.
create table if not exists public.bridge_legal_evidence_documents (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on update restrict on delete restrict,
  submitted_by text not null references public.bridge_profiles(user_id) on delete restrict,
  document_type text not null check (document_type in (
    'OWNERSHIP_AGREEMENT','CHAIN_OF_TITLE','AUTHORIZATION_LETTER','DISTRIBUTION_AGREEMENT','OTHER'
  )),
  file_name text not null check (length(trim(file_name)) between 1 and 160),
  object_key text not null unique check (length(trim(object_key)) > 0),
  content_type text not null check (content_type in ('application/pdf','image/jpeg','image/png')),
  expected_byte_size bigint not null check (expected_byte_size between 1 and 26214400),
  byte_size bigint,
  etag text,
  status text not null default 'PENDING_UPLOAD'
    check (status in ('PENDING_UPLOAD','UPLOAD_VERIFIED','UPLOAD_REJECTED')),
  confirmed_by text references public.bridge_profiles(user_id) on delete restrict,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (status = 'UPLOAD_VERIFIED' and byte_size = expected_byte_size and etag is not null and verified_at is not null)
    or (status <> 'UPLOAD_VERIFIED' and verified_at is null)
  )
);

create index if not exists bridge_legal_evidence_documents_title_created_idx
  on public.bridge_legal_evidence_documents(title_id, created_at desc);

create table if not exists public.bridge_legal_evidence_events (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.bridge_legal_evidence_documents(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  action text not null check (action in ('UPLOAD_REQUESTED','UPLOAD_VERIFIED','UPLOAD_REJECTED','SIGNED_DOWNLOAD_ISSUED')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.bridge_legal_review_events (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  grant_id uuid not null references public.bridge_rights_grants(id) on delete restrict,
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  decision text not null check (decision in ('APPROVE','REJECT')),
  reviewer_note text not null check (length(trim(reviewer_note)) between 8 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists bridge_legal_review_events_title_created_idx
  on public.bridge_legal_review_events(title_id, created_at desc);

alter table public.bridge_legal_review_events enable row level security;
alter table public.bridge_legal_review_events force row level security;
revoke all privileges on table public.bridge_legal_review_events from public, anon, authenticated, service_role;
grant select, insert on table public.bridge_legal_review_events to service_role;

create index if not exists bridge_legal_evidence_events_document_created_idx
  on public.bridge_legal_evidence_events(document_id, created_at);

alter table public.bridge_legal_evidence_documents enable row level security;
alter table public.bridge_legal_evidence_documents force row level security;
alter table public.bridge_legal_evidence_events enable row level security;
alter table public.bridge_legal_evidence_events force row level security;

revoke all privileges on table public.bridge_legal_evidence_documents from public, anon, authenticated, service_role;
revoke all privileges on table public.bridge_legal_evidence_events from public, anon, authenticated, service_role;
grant select, insert, update on table public.bridge_legal_evidence_documents to service_role;
grant select, insert on table public.bridge_legal_evidence_events to service_role;

create or replace function private.bridge_reject_legal_evidence_event_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Legal evidence event history is append-only';
end;
$$;

revoke all on function private.bridge_reject_legal_evidence_event_mutation() from public, anon, authenticated, service_role;
grant execute on function private.bridge_reject_legal_evidence_event_mutation() to service_role;
create trigger bridge_legal_evidence_events_immutable
before update or delete on public.bridge_legal_evidence_events
for each row execute function private.bridge_reject_legal_evidence_event_mutation();

create trigger bridge_legal_review_events_immutable
before update or delete on public.bridge_legal_review_events
for each row execute function private.bridge_reject_legal_evidence_event_mutation();

create or replace function private.bridge_guard_legal_evidence_document_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if
    new.id is distinct from old.id or
    new.title_id is distinct from old.title_id or
    new.submitted_by is distinct from old.submitted_by or
    new.document_type is distinct from old.document_type or
    new.file_name is distinct from old.file_name or
    new.object_key is distinct from old.object_key or
    new.content_type is distinct from old.content_type or
    new.expected_byte_size is distinct from old.expected_byte_size or
    new.created_at is distinct from old.created_at or
    old.status <> 'PENDING_UPLOAD' or
    new.status not in ('UPLOAD_VERIFIED','UPLOAD_REJECTED')
  then
    raise exception 'Legal evidence document metadata is immutable';
  end if;
  if new.status = 'UPLOAD_VERIFIED' and (
    new.byte_size is null or new.byte_size <> old.expected_byte_size or
    new.etag is null or new.confirmed_by is null or new.verified_at is null
  ) then
    raise exception 'Verified upload requires matching size, ETag, confirming actor and timestamp';
  end if;
  if new.status = 'UPLOAD_REJECTED' and new.verified_at is not null then
    raise exception 'Rejected upload cannot have a verification timestamp';
  end if;
  return new;
end;
$$;

revoke all on function private.bridge_guard_legal_evidence_document_update() from public, anon, authenticated, service_role;
grant execute on function private.bridge_guard_legal_evidence_document_update() to service_role;
create trigger bridge_legal_evidence_documents_guard_update
before update on public.bridge_legal_evidence_documents
for each row execute function private.bridge_guard_legal_evidence_document_update();

create or replace function private.bridge_reject_legal_evidence_document_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Legal evidence records cannot be deleted';
end;
$$;

revoke all on function private.bridge_reject_legal_evidence_document_delete() from public, anon, authenticated, service_role;
grant execute on function private.bridge_reject_legal_evidence_document_delete() to service_role;
create trigger bridge_legal_evidence_documents_no_delete
before delete on public.bridge_legal_evidence_documents
for each row execute function private.bridge_reject_legal_evidence_document_delete();
