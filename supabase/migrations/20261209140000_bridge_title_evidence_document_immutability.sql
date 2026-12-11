-- Freeze evidence-linked Creator Document rows after their one allowed
-- PENDING_UPLOAD -> VERIFIED/REVOKED transition. Other Creator Document
-- workflows are unaffected unless a document is linked to this evidence checklist.

create or replace function private.bridge_guard_title_evidence_creator_document_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  evidence_linked boolean;
begin
  select exists (
    select 1 from public.bridge_title_evidence_requirements r
    where r.latest_document_id = old.id
  ) or exists (
    select 1 from public.bridge_legal_evidence_reviews v
    where v.source_kind = 'creator_document' and v.document_id = old.id
  ) or exists (
    select 1 from public.bridge_title_evidence_events e
    where e.document_id = old.id
  ) into evidence_linked;

  if not evidence_linked then
    return new;
  end if;

  if old.status <> 'PENDING_UPLOAD'
    or new.id is distinct from old.id
    or new.owner_user_id is distinct from old.owner_user_id
    or new.owner_account_type is distinct from old.owner_account_type
    or new.owner_organization_id is distinct from old.owner_organization_id
    or new.document_type is distinct from old.document_type
    or new.file_name is distinct from old.file_name
    or new.content_type is distinct from old.content_type
    or new.byte_size is distinct from old.byte_size
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
    or new.status not in ('VERIFIED','REVOKED')
  then
    raise exception 'Title evidence document metadata is immutable'
      using errcode = '23514';
  end if;

  if new.status = 'VERIFIED' and (
    new.storage_key is distinct from old.storage_key || '.verified/' || old.id
    or new.checksum_sha256 is null
    or new.checksum_sha256 !~ '^[0-9a-f]{64}$'
    or new.verified_at is null
    or new.revoked_at is not null
  ) then
    raise exception 'Evidence verification requires sealed object key, SHA-256 and verification timestamp'
      using errcode = '23514';
  end if;

  if new.status = 'REVOKED' and (
    new.storage_key is distinct from old.storage_key
    or new.checksum_sha256 is not null
    or new.verified_at is not null
    or new.revoked_at is null
  ) then
    raise exception 'Pending evidence upload revocation state is invalid'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create or replace function private.bridge_reject_title_evidence_creator_document_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.bridge_title_document_links l
    where l.document_id = old.id
  ) then
    raise exception 'Title-linked Creator Documents cannot be deleted'
      using errcode = '23514';
  end if;
  return old;
end;
$$;

revoke all on function private.bridge_guard_title_evidence_creator_document_update() from public, anon, authenticated;
revoke all on function private.bridge_reject_title_evidence_creator_document_delete() from public, anon, authenticated;

drop trigger if exists bridge_creator_documents_title_evidence_guard_update on public.bridge_creator_documents;
create trigger bridge_creator_documents_title_evidence_guard_update
before update on public.bridge_creator_documents
for each row execute function private.bridge_guard_title_evidence_creator_document_update();

drop trigger if exists bridge_creator_documents_title_evidence_no_delete on public.bridge_creator_documents;
create trigger bridge_creator_documents_title_evidence_no_delete
before delete on public.bridge_creator_documents
for each row execute function private.bridge_reject_title_evidence_creator_document_delete();
