-- DIT evidence hardening. Testing/Preview migration only; do not apply to Production.
-- Per-file evidence captures the independently verified storage location and retries.
alter table public.bridge_dit_storage_objects
  add column if not exists namespace_name text,
  add column if not exists region_name text,
  add column if not exists attempt_count integer not null default 0 check (attempt_count >= 0),
  add column if not exists last_attempt_at timestamptz,
  add column if not exists last_error_code text;

create table if not exists public.bridge_dit_operation_attempts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.bridge_dit_ingest_sessions(id) on delete restrict,
  relative_path text,
  copy_type text check (copy_type in ('PRIMARY', 'RECOVERY')),
  operation text not null check (operation in (
    'MANIFEST_REGISTER', 'PRIMARY_UPLOAD_AUTH', 'PRIMARY_READBACK',
    'RECOVERY_COPY', 'RECOVERY_READBACK', 'RECONCILIATION', 'SIGNOFF'
  )),
  outcome text not null check (outcome in ('STARTED', 'PASS', 'FAIL', 'BLOCKED')),
  error_code text,
  evidence jsonb not null default '{}'::jsonb,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  check (relative_path is null or length(relative_path) > 0)
);

create index if not exists bridge_dit_operation_attempts_session_created_idx
  on public.bridge_dit_operation_attempts(session_id, created_at desc);
create index if not exists bridge_dit_operation_attempts_file_idx
  on public.bridge_dit_operation_attempts(session_id, relative_path, created_at desc);

alter table public.bridge_dit_operation_attempts enable row level security;
alter table public.bridge_dit_operation_attempts force row level security;
revoke all privileges on table public.bridge_dit_operation_attempts from public, anon, authenticated;

-- The registered source manifest is immutable after registration.
create or replace function public.bridge_dit_reject_manifest_mutation()
returns trigger
language plpgsql
set search_path = ''
as $dit_manifest$
begin
  raise exception 'DIT source manifest evidence is immutable';
end;
$dit_manifest$;

drop trigger if exists bridge_dit_ingest_files_immutable on public.bridge_dit_ingest_files;
create trigger bridge_dit_ingest_files_immutable
before update or delete on public.bridge_dit_ingest_files
for each row execute function public.bridge_dit_reject_manifest_mutation();

-- Attempts are append-only audit evidence.
drop trigger if exists bridge_dit_operation_attempts_immutable on public.bridge_dit_operation_attempts;
create trigger bridge_dit_operation_attempts_immutable
before update or delete on public.bridge_dit_operation_attempts
for each row execute function public.bridge_dit_reject_manifest_mutation();

-- Lock the canonical source manifest identity on the ingest session.
create or replace function public.bridge_dit_reject_session_manifest_mutation()
returns trigger
language plpgsql
set search_path = ''
as $dit_session$
begin
  if new.source_manifest_sha256 is distinct from old.source_manifest_sha256
    or new.source_file_count is distinct from old.source_file_count
    or new.source_total_bytes is distinct from old.source_total_bytes
    or new.source_root is distinct from old.source_root
    or new.source_volume is distinct from old.source_volume
  then
    raise exception 'DIT source manifest identity is immutable';
  end if;
  return new;
end;
$dit_session$;

revoke all on function public.bridge_dit_reject_manifest_mutation() from public, anon, authenticated;
revoke all on function public.bridge_dit_reject_session_manifest_mutation() from public, anon, authenticated;

drop trigger if exists bridge_dit_ingest_session_manifest_immutable on public.bridge_dit_ingest_sessions;
create trigger bridge_dit_ingest_session_manifest_immutable
before update on public.bridge_dit_ingest_sessions
for each row execute function public.bridge_dit_reject_session_manifest_mutation();
