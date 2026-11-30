-- Follow-up reconciliation for the existing Testing legal-evidence vault.
-- The original 20261129205417 migration is recorded in the Testing ledger but its
-- source file is absent from Git. This migration does not recreate that migration;
-- it binds the existing vault documents to a specific rights grant and closes
-- privileged status-transition bypasses. Apply only after reviewed migration replay.

begin;

alter table public.bridge_legal_evidence_documents
  add column if not exists rights_grant_id uuid,
  add column if not exists checksum_sha256 char(64);

alter table public.bridge_rights_evidence
  add column if not exists legal_evidence_document_id uuid;

do $
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_legal_evidence_documents_checksum_sha256_check'
      and conrelid = 'public.bridge_legal_evidence_documents'::regclass
  ) then
    alter table public.bridge_legal_evidence_documents
      add constraint bridge_legal_evidence_documents_checksum_sha256_check
      check (checksum_sha256 is null or checksum_sha256 ~ '^[0-9a-fA-F]{64}

create index if not exists bridge_rights_evidence_grant_status_idx
  on public.bridge_rights_evidence (title_id, rights_grant_id, evidence_type, status);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_legal_evidence_documents_rights_grant_fkey'
      and conrelid = 'public.bridge_legal_evidence_documents'::regclass
  ) then
    alter table public.bridge_legal_evidence_documents
      add constraint bridge_legal_evidence_documents_rights_grant_fkey
      foreign key (rights_grant_id) references public.bridge_rights_grants(id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_rights_evidence_legal_document_fkey'
      and conrelid = 'public.bridge_rights_evidence'::regclass
  ) then
    alter table public.bridge_rights_evidence
      add constraint bridge_rights_evidence_legal_document_fkey
      foreign key (legal_evidence_document_id)
      references public.bridge_legal_evidence_documents(id);
  end if;
end $$;

create or replace function private.bridge_assert_verified_grant_evidence(
  p_title_id text,
  p_grant_id uuid
) returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  required_type text;
begin
  if p_title_id is null or p_grant_id is null then
    raise exception 'A title and exact rights grant are required for legal approval'
      using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.bridge_rights_grants g
    where g.id = p_grant_id and g.title_id = p_title_id
  ) then
    raise exception 'Rights grant does not belong to this title'
      using errcode = '23514';
  end if;

  foreach required_type in array array[
    'EXECUTED_AGREEMENT',
    'OWNERSHIP_CHAIN',
    'SIGNATORY_AUTHORITY'
  ] loop
    if not exists (
      select 1
      from public.bridge_rights_evidence re
      join public.bridge_legal_evidence_documents d
        on d.id = re.legal_evidence_document_id
       and d.title_id = re.title_id
       and d.rights_grant_id = re.rights_grant_id
      where re.title_id = p_title_id
        and re.rights_grant_id = p_grant_id
        and re.evidence_type = required_type
        and re.status = 'VERIFIED'
        and re.reviewed_by is not null
        and re.reviewed_at is not null
        and re.reviewed_by <> re.submitted_by
        and re.checksum_sha256 = d.checksum_sha256
        and d.checksum_sha256 is not null
        and d.status = 'UPLOAD_VERIFIED'
        and d.byte_size = d.expected_byte_size
        and d.etag is not null
        and d.verified_at is not null
        and (
          (required_type = 'EXECUTED_AGREEMENT'
            and d.document_type in ('OWNERSHIP_AGREEMENT','DISTRIBUTION_AGREEMENT'))
          or (required_type = 'OWNERSHIP_CHAIN'
            and d.document_type = 'CHAIN_OF_TITLE')
          or (required_type = 'SIGNATORY_AUTHORITY'
            and d.document_type = 'AUTHORIZATION_LETTER')
        )
    ) then
      raise exception 'Required verified legal evidence is missing: %', required_type
        using errcode = '23514';
    end if;
  end loop;
end;
$function$;

create or replace function private.bridge_guard_legal_evidence_grant_binding()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  doc public.bridge_legal_evidence_documents%rowtype;
begin
  if new.legal_evidence_document_id is null then
    if new.status = 'VERIFIED' then
      raise exception 'Verified rights evidence must reference a vault document'
        using errcode = '23514';
    end if;
    return new;
  end if;

  select * into doc
  from public.bridge_legal_evidence_documents
  where id = new.legal_evidence_document_id
  for share;

  if not found
    or doc.title_id <> new.title_id
    or doc.rights_grant_id <> new.rights_grant_id
    or doc.status <> 'UPLOAD_VERIFIED'
    or doc.byte_size <> doc.expected_byte_size
    or doc.etag is null
    or doc.verified_at is null
  then
    raise exception 'Rights evidence must reference a verified vault document for the same title and grant'
      using errcode = '23514';
  end if;

  if new.status = 'VERIFIED' and (
    new.reviewed_by is null or new.reviewed_at is null
    or new.reviewed_by = new.submitted_by
    or not exists (
      select 1 from public.bridge_profiles p
      where p.user_id = new.reviewed_by
        and p.email_verified = true
        and p.internal_role in ('legal_reviewer','super_admin')
    )
  ) then
    raise exception 'An independent, verified Legal Reviewer is required to verify rights evidence'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

create or replace function private.bridge_guard_legal_case_approval()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'APPROVED' then
    perform private.bridge_assert_verified_grant_evidence(new.title_id, new.rights_grant_id);
    if new.reviewed_by is null or new.reviewed_at is null
      or not exists (
        select 1 from public.bridge_profiles p
        where p.user_id = new.reviewed_by
          and p.email_verified = true
          and p.internal_role in ('legal_reviewer','super_admin')
      ) then
      raise exception 'Approved legal case requires a verified Legal Reviewer'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_rights_grant_activation()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'VALID' and old.status is distinct from 'VALID' then
    perform private.bridge_assert_verified_grant_evidence(new.title_id, new.id);
    if not exists (
      select 1 from public.bridge_legal_cases lc
      where lc.title_id = new.title_id
        and lc.rights_grant_id = new.id
        and lc.status = 'APPROVED'
    ) then
      raise exception 'A matching approved legal case is required before activating a rights grant'
        using errcode = '23514';
    end if;
  elsif old.status = 'VALID' and new.status in ('REVOKED','EXPIRED') then
    update public.bridge_loop_publications
      set authorization_status = 'revoked', revoked_at = now(), updated_at = now()
      where rights_grant_id = new.id and authorization_status = 'authorized';
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_title_licensing_ready()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'LICENSING_READY' and old.status is distinct from 'LICENSING_READY' then
    if not exists (
      select 1
      from public.bridge_rights_grants g
      join public.bridge_legal_cases lc
        on lc.title_id = g.title_id
       and lc.rights_grant_id = g.id
       and lc.status = 'APPROVED'
      where g.title_id = new.id and g.status = 'VALID'
    ) then
      raise exception 'LICENSING_READY requires a matching valid grant and approved legal case'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_loop_publication_authorization()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.authorization_status = 'authorized' then
    if new.rights_grant_id is null then
      raise exception 'Loop publication requires an exact Bridge rights grant'
        using errcode = '23514';
    end if;
    perform private.bridge_assert_verified_grant_evidence(new.bridge_title_id, new.rights_grant_id);
    if not exists (
      select 1 from public.bridge_rights_grants g
      join public.bridge_legal_cases lc
        on lc.title_id = g.title_id and lc.rights_grant_id = g.id and lc.status = 'APPROVED'
      where g.id = new.rights_grant_id and g.title_id = new.bridge_title_id and g.status = 'VALID'
    ) then
      raise exception 'Loop publication requires a currently valid grant and approved legal case'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_verified_rights_evidence_immutability()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception 'Rights evidence is append-only; create a superseding review record'
      using errcode = '23514';
  end if;
  if old.status = 'VERIFIED' then
    raise exception 'Verified rights evidence is immutable'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_rights_evidence_grant_binding on public.bridge_rights_evidence;
create trigger bridge_rights_evidence_grant_binding
before insert or update on public.bridge_rights_evidence
for each row execute function private.bridge_guard_legal_evidence_grant_binding();

drop trigger if exists bridge_legal_case_approval_guard on public.bridge_legal_cases;
create trigger bridge_legal_case_approval_guard
before insert or update of status, title_id, rights_grant_id on public.bridge_legal_cases
for each row execute function private.bridge_guard_legal_case_approval();

drop trigger if exists bridge_rights_grant_activation_guard on public.bridge_rights_grants;
create trigger bridge_rights_grant_activation_guard
before update of status on public.bridge_rights_grants
for each row execute function private.bridge_guard_rights_grant_activation();

drop trigger if exists bridge_title_licensing_ready_guard on public.bridge_titles;

drop trigger if exists bridge_loop_publication_authorization_guard on public.bridge_loop_publications;
create trigger bridge_loop_publication_authorization_guard
before insert or update on public.bridge_loop_publications
for each row execute function private.bridge_guard_loop_publication_authorization();

drop trigger if exists bridge_verified_rights_evidence_immutability on public.bridge_rights_evidence;
create trigger bridge_verified_rights_evidence_immutability
before update or delete on public.bridge_rights_evidence
for each row execute function private.bridge_guard_verified_rights_evidence_immutability();


create trigger bridge_title_licensing_ready_guard
before update of status on public.bridge_titles
for each row execute function private.bridge_guard_title_licensing_ready();

-- A verified upload can only be reached through the pending-upload update
-- path after the server has verified and sealed the OCI object.
create or replace function private.bridge_guard_legal_evidence_document_insert()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status <> 'PENDING_UPLOAD'
    or new.byte_size is not null
    or new.etag is not null
    or new.confirmed_by is not null
    or new.verified_at is not null
    or new.checksum_sha256 is not null
    or new.rights_grant_id is null
  then
    raise exception 'Legal evidence must begin as a grant-bound pending upload'
      using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.bridge_rights_grants g
    where g.id = new.rights_grant_id and g.title_id = new.title_id and g.status = 'DRAFT'
  ) then
    raise exception 'Legal evidence must reference a DRAFT grant for the same title'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_legal_evidence_document_insert_guard on public.bridge_legal_evidence_documents;
create trigger bridge_legal_evidence_document_insert_guard
before insert on public.bridge_legal_evidence_documents
for each row execute function private.bridge_guard_legal_evidence_document_insert();

-- Permit the upload verifier to replace the untrusted upload key with only
-- the deterministic sealed-copy key after a successful OCI copy verification.
create or replace function private.bridge_guard_legal_evidence_document_update()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if
    new.id is distinct from old.id or
    new.title_id is distinct from old.title_id or
    new.submitted_by is distinct from old.submitted_by or
    new.rights_grant_id is distinct from old.rights_grant_id or
    (old.status <> 'PENDING_UPLOAD' and new.checksum_sha256 is distinct from old.checksum_sha256) or
    new.document_type is distinct from old.document_type or
    new.file_name is distinct from old.file_name or
    (new.object_key is distinct from old.object_key
      and new.object_key is distinct from old.object_key || '.verified/' || old.id::text) or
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
    new.etag is null or new.confirmed_by is null or new.verified_at is null or
    new.object_key is distinct from old.object_key || '.verified/' || old.id::text
  ) then
    raise exception 'Verified upload requires a sealed object, matching size, ETag, confirming actor and timestamp';
  end if;
  if new.status = 'UPLOAD_REJECTED' and new.verified_at is not null then
    raise exception 'Rejected upload cannot have a verification timestamp';
  end if;
  return new;
end;
$function$;

-- Preserve grant binding as immutable document identity, in addition to the
-- metadata fields already protected by the vault's original trigger.
create or replace function private.bridge_guard_legal_evidence_grant_immutability()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.rights_grant_id is distinct from old.rights_grant_id then
    raise exception 'Legal evidence grant binding is immutable';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_legal_evidence_grant_immutability on public.bridge_legal_evidence_documents;
create trigger bridge_legal_evidence_grant_immutability
before update on public.bridge_legal_evidence_documents
for each row execute function private.bridge_guard_legal_evidence_grant_immutability();

revoke all on function private.bridge_assert_verified_grant_evidence(text, uuid) from public;
revoke all on function private.bridge_guard_legal_evidence_grant_binding() from public;
revoke all on function private.bridge_guard_legal_case_approval() from public;
revoke all on function private.bridge_guard_rights_grant_activation() from public;
revoke all on function private.bridge_guard_title_licensing_ready() from public;
revoke all on function private.bridge_guard_legal_evidence_grant_immutability() from public;
revoke all on function private.bridge_guard_loop_publication_authorization() from public;
revoke all on function private.bridge_guard_verified_rights_evidence_immutability() from public;

commit;
);
  end if;
end $;

alter table public.bridge_loop_publications
  add column if not exists rights_grant_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_loop_publications_rights_grant_fkey'
      and conrelid = 'public.bridge_loop_publications'::regclass
  ) then
    alter table public.bridge_loop_publications
      add constraint bridge_loop_publications_rights_grant_fkey
      foreign key (rights_grant_id) references public.bridge_rights_grants(id);
  end if;
end $$;

create index if not exists bridge_legal_evidence_documents_grant_idx
  on public.bridge_legal_evidence_documents (title_id, rights_grant_id, document_type, status);

create index if not exists bridge_rights_evidence_grant_status_idx
  on public.bridge_rights_evidence (title_id, rights_grant_id, evidence_type, status);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_legal_evidence_documents_rights_grant_fkey'
      and conrelid = 'public.bridge_legal_evidence_documents'::regclass
  ) then
    alter table public.bridge_legal_evidence_documents
      add constraint bridge_legal_evidence_documents_rights_grant_fkey
      foreign key (rights_grant_id) references public.bridge_rights_grants(id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_rights_evidence_legal_document_fkey'
      and conrelid = 'public.bridge_rights_evidence'::regclass
  ) then
    alter table public.bridge_rights_evidence
      add constraint bridge_rights_evidence_legal_document_fkey
      foreign key (legal_evidence_document_id)
      references public.bridge_legal_evidence_documents(id);
  end if;
end $$;

create or replace function private.bridge_assert_verified_grant_evidence(
  p_title_id text,
  p_grant_id uuid
) returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  required_type text;
begin
  if p_title_id is null or p_grant_id is null then
    raise exception 'A title and exact rights grant are required for legal approval'
      using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.bridge_rights_grants g
    where g.id = p_grant_id and g.title_id = p_title_id
  ) then
    raise exception 'Rights grant does not belong to this title'
      using errcode = '23514';
  end if;

  foreach required_type in array array[
    'EXECUTED_AGREEMENT',
    'OWNERSHIP_CHAIN',
    'SIGNATORY_AUTHORITY'
  ] loop
    if not exists (
      select 1
      from public.bridge_rights_evidence re
      join public.bridge_legal_evidence_documents d
        on d.id = re.legal_evidence_document_id
       and d.title_id = re.title_id
       and d.rights_grant_id = re.rights_grant_id
      where re.title_id = p_title_id
        and re.rights_grant_id = p_grant_id
        and re.evidence_type = required_type
        and re.status = 'VERIFIED'
        and re.reviewed_by is not null
        and re.reviewed_at is not null
        and re.reviewed_by <> re.submitted_by
        and d.status = 'UPLOAD_VERIFIED'
        and d.byte_size = d.expected_byte_size
        and d.etag is not null
        and d.verified_at is not null
        and (
          (required_type = 'EXECUTED_AGREEMENT'
            and d.document_type in ('OWNERSHIP_AGREEMENT','DISTRIBUTION_AGREEMENT'))
          or (required_type = 'OWNERSHIP_CHAIN'
            and d.document_type = 'CHAIN_OF_TITLE')
          or (required_type = 'SIGNATORY_AUTHORITY'
            and d.document_type = 'AUTHORIZATION_LETTER')
        )
    ) then
      raise exception 'Required verified legal evidence is missing: %', required_type
        using errcode = '23514';
    end if;
  end loop;
end;
$function$;

create or replace function private.bridge_guard_legal_evidence_grant_binding()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  doc public.bridge_legal_evidence_documents%rowtype;
begin
  if new.legal_evidence_document_id is null then
    if new.status = 'VERIFIED' then
      raise exception 'Verified rights evidence must reference a vault document'
        using errcode = '23514';
    end if;
    return new;
  end if;

  select * into doc
  from public.bridge_legal_evidence_documents
  where id = new.legal_evidence_document_id
  for share;

  if not found
    or doc.title_id <> new.title_id
    or doc.rights_grant_id <> new.rights_grant_id
    or doc.status <> 'UPLOAD_VERIFIED'
    or doc.byte_size <> doc.expected_byte_size
    or doc.etag is null
    or doc.verified_at is null
  then
    raise exception 'Rights evidence must reference a verified vault document for the same title and grant'
      using errcode = '23514';
  end if;

  if new.status = 'VERIFIED' and (
    new.reviewed_by is null or new.reviewed_at is null
    or new.reviewed_by = new.submitted_by
  ) then
    raise exception 'Independent legal review is required to verify rights evidence'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

create or replace function private.bridge_guard_legal_case_approval()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'APPROVED' then
    perform private.bridge_assert_verified_grant_evidence(new.title_id, new.rights_grant_id);
    if new.reviewed_by is null or new.reviewed_at is null then
      raise exception 'Approved legal case requires an identified reviewer and timestamp'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_rights_grant_activation()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'VALID' and old.status is distinct from 'VALID' then
    perform private.bridge_assert_verified_grant_evidence(new.title_id, new.id);
    if not exists (
      select 1 from public.bridge_legal_cases lc
      where lc.title_id = new.title_id
        and lc.rights_grant_id = new.id
        and lc.status = 'APPROVED'
    ) then
      raise exception 'A matching approved legal case is required before activating a rights grant'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_title_licensing_ready()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'LICENSING_READY' and old.status is distinct from 'LICENSING_READY' then
    if not exists (
      select 1
      from public.bridge_rights_grants g
      join public.bridge_legal_cases lc
        on lc.title_id = g.title_id
       and lc.rights_grant_id = g.id
       and lc.status = 'APPROVED'
      where g.title_id = new.id and g.status = 'VALID'
    ) then
      raise exception 'LICENSING_READY requires a matching valid grant and approved legal case'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_rights_evidence_grant_binding on public.bridge_rights_evidence;
create trigger bridge_rights_evidence_grant_binding
before insert or update on public.bridge_rights_evidence
for each row execute function private.bridge_guard_legal_evidence_grant_binding();

drop trigger if exists bridge_legal_case_approval_guard on public.bridge_legal_cases;
create trigger bridge_legal_case_approval_guard
before insert or update of status, title_id, rights_grant_id on public.bridge_legal_cases
for each row execute function private.bridge_guard_legal_case_approval();

drop trigger if exists bridge_rights_grant_activation_guard on public.bridge_rights_grants;
create trigger bridge_rights_grant_activation_guard
before update of status on public.bridge_rights_grants
for each row execute function private.bridge_guard_rights_grant_activation();

drop trigger if exists bridge_title_licensing_ready_guard on public.bridge_titles;
create trigger bridge_title_licensing_ready_guard
before update of status on public.bridge_titles
for each row execute function private.bridge_guard_title_licensing_ready();

-- Permit the upload verifier to replace the untrusted upload key with only
-- the deterministic sealed-copy key after a successful OCI copy verification.
create or replace function private.bridge_guard_legal_evidence_document_update()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if
    new.id is distinct from old.id or
    new.title_id is distinct from old.title_id or
    new.submitted_by is distinct from old.submitted_by or
    new.rights_grant_id is distinct from old.rights_grant_id or
    new.document_type is distinct from old.document_type or
    new.file_name is distinct from old.file_name or
    (new.object_key is distinct from old.object_key
      and new.object_key is distinct from old.object_key || '.verified/' || old.id::text) or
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
    new.etag is null or new.confirmed_by is null or new.verified_at is null or
    new.object_key is distinct from old.object_key || '.verified/' || old.id::text
  ) then
    raise exception 'Verified upload requires a sealed object, matching size, ETag, confirming actor and timestamp';
  end if;
  if new.status = 'UPLOAD_REJECTED' and new.verified_at is not null then
    raise exception 'Rejected upload cannot have a verification timestamp';
  end if;
  return new;
end;
$function$;

-- Preserve grant binding as immutable document identity, in addition to the
-- metadata fields already protected by the vault's original trigger.
create or replace function private.bridge_guard_legal_evidence_grant_immutability()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.rights_grant_id is distinct from old.rights_grant_id then
    raise exception 'Legal evidence grant binding is immutable';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_legal_evidence_grant_immutability on public.bridge_legal_evidence_documents;
create trigger bridge_legal_evidence_grant_immutability
before update on public.bridge_legal_evidence_documents
for each row execute function private.bridge_guard_legal_evidence_grant_immutability();

revoke all on function private.bridge_assert_verified_grant_evidence(text, uuid) from public;
revoke all on function private.bridge_guard_legal_evidence_grant_binding() from public;
revoke all on function private.bridge_guard_legal_case_approval() from public;
revoke all on function private.bridge_guard_rights_grant_activation() from public;
revoke all on function private.bridge_guard_title_licensing_ready() from public;
revoke all on function private.bridge_guard_legal_evidence_grant_immutability() from public;

commit;
);
  end if;
end $;

create index if not exists bridge_legal_evidence_documents_grant_idx
  on public.bridge_legal_evidence_documents (title_id, rights_grant_id, document_type, status);

create index if not exists bridge_rights_evidence_grant_status_idx
  on public.bridge_rights_evidence (title_id, rights_grant_id, evidence_type, status);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_legal_evidence_documents_rights_grant_fkey'
      and conrelid = 'public.bridge_legal_evidence_documents'::regclass
  ) then
    alter table public.bridge_legal_evidence_documents
      add constraint bridge_legal_evidence_documents_rights_grant_fkey
      foreign key (rights_grant_id) references public.bridge_rights_grants(id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_rights_evidence_legal_document_fkey'
      and conrelid = 'public.bridge_rights_evidence'::regclass
  ) then
    alter table public.bridge_rights_evidence
      add constraint bridge_rights_evidence_legal_document_fkey
      foreign key (legal_evidence_document_id)
      references public.bridge_legal_evidence_documents(id);
  end if;
end $$;

create or replace function private.bridge_assert_verified_grant_evidence(
  p_title_id text,
  p_grant_id uuid
) returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  required_type text;
begin
  if p_title_id is null or p_grant_id is null then
    raise exception 'A title and exact rights grant are required for legal approval'
      using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.bridge_rights_grants g
    where g.id = p_grant_id and g.title_id = p_title_id
  ) then
    raise exception 'Rights grant does not belong to this title'
      using errcode = '23514';
  end if;

  foreach required_type in array array[
    'EXECUTED_AGREEMENT',
    'OWNERSHIP_CHAIN',
    'SIGNATORY_AUTHORITY'
  ] loop
    if not exists (
      select 1
      from public.bridge_rights_evidence re
      join public.bridge_legal_evidence_documents d
        on d.id = re.legal_evidence_document_id
       and d.title_id = re.title_id
       and d.rights_grant_id = re.rights_grant_id
      where re.title_id = p_title_id
        and re.rights_grant_id = p_grant_id
        and re.evidence_type = required_type
        and re.status = 'VERIFIED'
        and re.reviewed_by is not null
        and re.reviewed_at is not null
        and re.reviewed_by <> re.submitted_by
        and d.status = 'UPLOAD_VERIFIED'
        and d.byte_size = d.expected_byte_size
        and d.etag is not null
        and d.verified_at is not null
        and (
          (required_type = 'EXECUTED_AGREEMENT'
            and d.document_type in ('OWNERSHIP_AGREEMENT','DISTRIBUTION_AGREEMENT'))
          or (required_type = 'OWNERSHIP_CHAIN'
            and d.document_type = 'CHAIN_OF_TITLE')
          or (required_type = 'SIGNATORY_AUTHORITY'
            and d.document_type = 'AUTHORIZATION_LETTER')
        )
    ) then
      raise exception 'Required verified legal evidence is missing: %', required_type
        using errcode = '23514';
    end if;
  end loop;
end;
$function$;

create or replace function private.bridge_guard_legal_evidence_grant_binding()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  doc public.bridge_legal_evidence_documents%rowtype;
begin
  if new.legal_evidence_document_id is null then
    if new.status = 'VERIFIED' then
      raise exception 'Verified rights evidence must reference a vault document'
        using errcode = '23514';
    end if;
    return new;
  end if;

  select * into doc
  from public.bridge_legal_evidence_documents
  where id = new.legal_evidence_document_id
  for share;

  if not found
    or doc.title_id <> new.title_id
    or doc.rights_grant_id <> new.rights_grant_id
    or doc.status <> 'UPLOAD_VERIFIED'
    or doc.byte_size <> doc.expected_byte_size
    or doc.etag is null
    or doc.verified_at is null
  then
    raise exception 'Rights evidence must reference a verified vault document for the same title and grant'
      using errcode = '23514';
  end if;

  if new.status = 'VERIFIED' and (
    new.reviewed_by is null or new.reviewed_at is null
    or new.reviewed_by = new.submitted_by
  ) then
    raise exception 'Independent legal review is required to verify rights evidence'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

create or replace function private.bridge_guard_legal_case_approval()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'APPROVED' then
    perform private.bridge_assert_verified_grant_evidence(new.title_id, new.rights_grant_id);
    if new.reviewed_by is null or new.reviewed_at is null then
      raise exception 'Approved legal case requires an identified reviewer and timestamp'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_rights_grant_activation()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'VALID' and old.status is distinct from 'VALID' then
    perform private.bridge_assert_verified_grant_evidence(new.title_id, new.id);
    if not exists (
      select 1 from public.bridge_legal_cases lc
      where lc.title_id = new.title_id
        and lc.rights_grant_id = new.id
        and lc.status = 'APPROVED'
    ) then
      raise exception 'A matching approved legal case is required before activating a rights grant'
        using errcode = '23514';
    end if;
  elsif old.status = 'VALID' and new.status in ('REVOKED','EXPIRED') then
    update public.bridge_loop_publications
      set authorization_status = 'revoked', revoked_at = now(), updated_at = now()
      where rights_grant_id = new.id and authorization_status = 'authorized';
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_title_licensing_ready()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'LICENSING_READY' and old.status is distinct from 'LICENSING_READY' then
    if not exists (
      select 1
      from public.bridge_rights_grants g
      join public.bridge_legal_cases lc
        on lc.title_id = g.title_id
       and lc.rights_grant_id = g.id
       and lc.status = 'APPROVED'
      where g.title_id = new.id and g.status = 'VALID'
    ) then
      raise exception 'LICENSING_READY requires a matching valid grant and approved legal case'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_loop_publication_authorization()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.authorization_status = 'authorized' then
    if new.rights_grant_id is null then
      raise exception 'Loop publication requires an exact Bridge rights grant'
        using errcode = '23514';
    end if;
    perform private.bridge_assert_verified_grant_evidence(new.bridge_title_id, new.rights_grant_id);
    if not exists (
      select 1 from public.bridge_rights_grants g
      join public.bridge_legal_cases lc
        on lc.title_id = g.title_id and lc.rights_grant_id = g.id and lc.status = 'APPROVED'
      where g.id = new.rights_grant_id and g.title_id = new.bridge_title_id and g.status = 'VALID'
    ) then
      raise exception 'Loop publication requires a currently valid grant and approved legal case'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_verified_rights_evidence_immutability()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception 'Rights evidence is append-only; create a superseding review record'
      using errcode = '23514';
  end if;
  if old.status = 'VERIFIED' then
    raise exception 'Verified rights evidence is immutable'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_rights_evidence_grant_binding on public.bridge_rights_evidence;
create trigger bridge_rights_evidence_grant_binding
before insert or update on public.bridge_rights_evidence
for each row execute function private.bridge_guard_legal_evidence_grant_binding();

drop trigger if exists bridge_legal_case_approval_guard on public.bridge_legal_cases;
create trigger bridge_legal_case_approval_guard
before insert or update of status, title_id, rights_grant_id on public.bridge_legal_cases
for each row execute function private.bridge_guard_legal_case_approval();

drop trigger if exists bridge_rights_grant_activation_guard on public.bridge_rights_grants;
create trigger bridge_rights_grant_activation_guard
before update of status on public.bridge_rights_grants
for each row execute function private.bridge_guard_rights_grant_activation();

drop trigger if exists bridge_title_licensing_ready_guard on public.bridge_titles;

drop trigger if exists bridge_loop_publication_authorization_guard on public.bridge_loop_publications;
create trigger bridge_loop_publication_authorization_guard
before insert or update on public.bridge_loop_publications
for each row execute function private.bridge_guard_loop_publication_authorization();

drop trigger if exists bridge_verified_rights_evidence_immutability on public.bridge_rights_evidence;
create trigger bridge_verified_rights_evidence_immutability
before update or delete on public.bridge_rights_evidence
for each row execute function private.bridge_guard_verified_rights_evidence_immutability();


create trigger bridge_title_licensing_ready_guard
before update of status on public.bridge_titles
for each row execute function private.bridge_guard_title_licensing_ready();

-- Permit the upload verifier to replace the untrusted upload key with only
-- the deterministic sealed-copy key after a successful OCI copy verification.
create or replace function private.bridge_guard_legal_evidence_document_update()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if
    new.id is distinct from old.id or
    new.title_id is distinct from old.title_id or
    new.submitted_by is distinct from old.submitted_by or
    new.rights_grant_id is distinct from old.rights_grant_id or
    (old.status <> 'PENDING_UPLOAD' and new.checksum_sha256 is distinct from old.checksum_sha256) or
    new.document_type is distinct from old.document_type or
    new.file_name is distinct from old.file_name or
    (new.object_key is distinct from old.object_key
      and new.object_key is distinct from old.object_key || '.verified/' || old.id::text) or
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
    new.etag is null or new.confirmed_by is null or new.verified_at is null or
    new.object_key is distinct from old.object_key || '.verified/' || old.id::text
  ) then
    raise exception 'Verified upload requires a sealed object, matching size, ETag, confirming actor and timestamp';
  end if;
  if new.status = 'UPLOAD_REJECTED' and new.verified_at is not null then
    raise exception 'Rejected upload cannot have a verification timestamp';
  end if;
  return new;
end;
$function$;

-- Preserve grant binding as immutable document identity, in addition to the
-- metadata fields already protected by the vault's original trigger.
create or replace function private.bridge_guard_legal_evidence_grant_immutability()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.rights_grant_id is distinct from old.rights_grant_id then
    raise exception 'Legal evidence grant binding is immutable';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_legal_evidence_grant_immutability on public.bridge_legal_evidence_documents;
create trigger bridge_legal_evidence_grant_immutability
before update on public.bridge_legal_evidence_documents
for each row execute function private.bridge_guard_legal_evidence_grant_immutability();

revoke all on function private.bridge_assert_verified_grant_evidence(text, uuid) from public;
revoke all on function private.bridge_guard_legal_evidence_grant_binding() from public;
revoke all on function private.bridge_guard_legal_case_approval() from public;
revoke all on function private.bridge_guard_rights_grant_activation() from public;
revoke all on function private.bridge_guard_title_licensing_ready() from public;
revoke all on function private.bridge_guard_legal_evidence_grant_immutability() from public;
revoke all on function private.bridge_guard_loop_publication_authorization() from public;
revoke all on function private.bridge_guard_verified_rights_evidence_immutability() from public;

commit;
);
  end if;
end $;

alter table public.bridge_loop_publications
  add column if not exists rights_grant_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_loop_publications_rights_grant_fkey'
      and conrelid = 'public.bridge_loop_publications'::regclass
  ) then
    alter table public.bridge_loop_publications
      add constraint bridge_loop_publications_rights_grant_fkey
      foreign key (rights_grant_id) references public.bridge_rights_grants(id);
  end if;
end $$;

create index if not exists bridge_legal_evidence_documents_grant_idx
  on public.bridge_legal_evidence_documents (title_id, rights_grant_id, document_type, status);

create index if not exists bridge_rights_evidence_grant_status_idx
  on public.bridge_rights_evidence (title_id, rights_grant_id, evidence_type, status);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_legal_evidence_documents_rights_grant_fkey'
      and conrelid = 'public.bridge_legal_evidence_documents'::regclass
  ) then
    alter table public.bridge_legal_evidence_documents
      add constraint bridge_legal_evidence_documents_rights_grant_fkey
      foreign key (rights_grant_id) references public.bridge_rights_grants(id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_rights_evidence_legal_document_fkey'
      and conrelid = 'public.bridge_rights_evidence'::regclass
  ) then
    alter table public.bridge_rights_evidence
      add constraint bridge_rights_evidence_legal_document_fkey
      foreign key (legal_evidence_document_id)
      references public.bridge_legal_evidence_documents(id);
  end if;
end $$;

create or replace function private.bridge_assert_verified_grant_evidence(
  p_title_id text,
  p_grant_id uuid
) returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  required_type text;
begin
  if p_title_id is null or p_grant_id is null then
    raise exception 'A title and exact rights grant are required for legal approval'
      using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.bridge_rights_grants g
    where g.id = p_grant_id and g.title_id = p_title_id
  ) then
    raise exception 'Rights grant does not belong to this title'
      using errcode = '23514';
  end if;

  foreach required_type in array array[
    'EXECUTED_AGREEMENT',
    'OWNERSHIP_CHAIN',
    'SIGNATORY_AUTHORITY'
  ] loop
    if not exists (
      select 1
      from public.bridge_rights_evidence re
      join public.bridge_legal_evidence_documents d
        on d.id = re.legal_evidence_document_id
       and d.title_id = re.title_id
       and d.rights_grant_id = re.rights_grant_id
      where re.title_id = p_title_id
        and re.rights_grant_id = p_grant_id
        and re.evidence_type = required_type
        and re.status = 'VERIFIED'
        and re.reviewed_by is not null
        and re.reviewed_at is not null
        and re.reviewed_by <> re.submitted_by
        and d.status = 'UPLOAD_VERIFIED'
        and d.byte_size = d.expected_byte_size
        and d.etag is not null
        and d.verified_at is not null
        and (
          (required_type = 'EXECUTED_AGREEMENT'
            and d.document_type in ('OWNERSHIP_AGREEMENT','DISTRIBUTION_AGREEMENT'))
          or (required_type = 'OWNERSHIP_CHAIN'
            and d.document_type = 'CHAIN_OF_TITLE')
          or (required_type = 'SIGNATORY_AUTHORITY'
            and d.document_type = 'AUTHORIZATION_LETTER')
        )
    ) then
      raise exception 'Required verified legal evidence is missing: %', required_type
        using errcode = '23514';
    end if;
  end loop;
end;
$function$;

create or replace function private.bridge_guard_legal_evidence_grant_binding()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  doc public.bridge_legal_evidence_documents%rowtype;
begin
  if new.legal_evidence_document_id is null then
    if new.status = 'VERIFIED' then
      raise exception 'Verified rights evidence must reference a vault document'
        using errcode = '23514';
    end if;
    return new;
  end if;

  select * into doc
  from public.bridge_legal_evidence_documents
  where id = new.legal_evidence_document_id
  for share;

  if not found
    or doc.title_id <> new.title_id
    or doc.rights_grant_id <> new.rights_grant_id
    or doc.status <> 'UPLOAD_VERIFIED'
    or doc.byte_size <> doc.expected_byte_size
    or doc.etag is null
    or doc.verified_at is null
  then
    raise exception 'Rights evidence must reference a verified vault document for the same title and grant'
      using errcode = '23514';
  end if;

  if new.status = 'VERIFIED' and (
    new.reviewed_by is null or new.reviewed_at is null
    or new.reviewed_by = new.submitted_by
  ) then
    raise exception 'Independent legal review is required to verify rights evidence'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

create or replace function private.bridge_guard_legal_case_approval()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'APPROVED' then
    perform private.bridge_assert_verified_grant_evidence(new.title_id, new.rights_grant_id);
    if new.reviewed_by is null or new.reviewed_at is null then
      raise exception 'Approved legal case requires an identified reviewer and timestamp'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_rights_grant_activation()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'VALID' and old.status is distinct from 'VALID' then
    perform private.bridge_assert_verified_grant_evidence(new.title_id, new.id);
    if not exists (
      select 1 from public.bridge_legal_cases lc
      where lc.title_id = new.title_id
        and lc.rights_grant_id = new.id
        and lc.status = 'APPROVED'
    ) then
      raise exception 'A matching approved legal case is required before activating a rights grant'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_title_licensing_ready()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'LICENSING_READY' and old.status is distinct from 'LICENSING_READY' then
    if not exists (
      select 1
      from public.bridge_rights_grants g
      join public.bridge_legal_cases lc
        on lc.title_id = g.title_id
       and lc.rights_grant_id = g.id
       and lc.status = 'APPROVED'
      where g.title_id = new.id and g.status = 'VALID'
    ) then
      raise exception 'LICENSING_READY requires a matching valid grant and approved legal case'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_rights_evidence_grant_binding on public.bridge_rights_evidence;
create trigger bridge_rights_evidence_grant_binding
before insert or update on public.bridge_rights_evidence
for each row execute function private.bridge_guard_legal_evidence_grant_binding();

drop trigger if exists bridge_legal_case_approval_guard on public.bridge_legal_cases;
create trigger bridge_legal_case_approval_guard
before insert or update of status, title_id, rights_grant_id on public.bridge_legal_cases
for each row execute function private.bridge_guard_legal_case_approval();

drop trigger if exists bridge_rights_grant_activation_guard on public.bridge_rights_grants;
create trigger bridge_rights_grant_activation_guard
before update of status on public.bridge_rights_grants
for each row execute function private.bridge_guard_rights_grant_activation();

drop trigger if exists bridge_title_licensing_ready_guard on public.bridge_titles;
create trigger bridge_title_licensing_ready_guard
before update of status on public.bridge_titles
for each row execute function private.bridge_guard_title_licensing_ready();

-- Permit the upload verifier to replace the untrusted upload key with only
-- the deterministic sealed-copy key after a successful OCI copy verification.
create or replace function private.bridge_guard_legal_evidence_document_update()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if
    new.id is distinct from old.id or
    new.title_id is distinct from old.title_id or
    new.submitted_by is distinct from old.submitted_by or
    new.rights_grant_id is distinct from old.rights_grant_id or
    new.document_type is distinct from old.document_type or
    new.file_name is distinct from old.file_name or
    (new.object_key is distinct from old.object_key
      and new.object_key is distinct from old.object_key || '.verified/' || old.id::text) or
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
    new.etag is null or new.confirmed_by is null or new.verified_at is null or
    new.object_key is distinct from old.object_key || '.verified/' || old.id::text
  ) then
    raise exception 'Verified upload requires a sealed object, matching size, ETag, confirming actor and timestamp';
  end if;
  if new.status = 'UPLOAD_REJECTED' and new.verified_at is not null then
    raise exception 'Rejected upload cannot have a verification timestamp';
  end if;
  return new;
end;
$function$;

-- Preserve grant binding as immutable document identity, in addition to the
-- metadata fields already protected by the vault's original trigger.
create or replace function private.bridge_guard_legal_evidence_grant_immutability()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.rights_grant_id is distinct from old.rights_grant_id then
    raise exception 'Legal evidence grant binding is immutable';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_legal_evidence_grant_immutability on public.bridge_legal_evidence_documents;
create trigger bridge_legal_evidence_grant_immutability
before update on public.bridge_legal_evidence_documents
for each row execute function private.bridge_guard_legal_evidence_grant_immutability();

revoke all on function private.bridge_assert_verified_grant_evidence(text, uuid) from public;
revoke all on function private.bridge_guard_legal_evidence_grant_binding() from public;
revoke all on function private.bridge_guard_legal_case_approval() from public;
revoke all on function private.bridge_guard_rights_grant_activation() from public;
revoke all on function private.bridge_guard_title_licensing_ready() from public;
revoke all on function private.bridge_guard_legal_evidence_grant_immutability() from public;

commit;
