-- Resumable, server-only bookkeeping for Hostinger -> OCI correspondence archives.
-- Message bodies and attachments remain in OCI objects, never in Postgres.
create table if not exists private.bridge_correspondence_archive_jobs (
  id uuid primary key default gen_random_uuid(),
  source_provider text not null default 'hostinger'
    check (source_provider = 'hostinger'),
  source_mailbox text not null
    check (length(source_mailbox) between 3 and 320),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'paused', 'failed', 'completed')),
  folder_cursor text,
  page_cursor integer not null default 1 check (page_cursor > 0),
  messages_discovered bigint not null default 0 check (messages_discovered >= 0),
  messages_verified bigint not null default 0 check (messages_verified >= 0),
  messages_failed bigint not null default 0 check (messages_failed >= 0),
  last_error_code text check (last_error_code is null or length(last_error_code) <= 80),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bridge_correspondence_archive_jobs_status_idx
  on private.bridge_correspondence_archive_jobs (status, created_at desc);

create table if not exists private.bridge_correspondence_archive_items (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references private.bridge_correspondence_archive_jobs(id) on delete cascade,
  folder_path text not null check (length(folder_path) between 1 and 512),
  source_uidvalidity bigint not null check (source_uidvalidity > 0),
  source_uid bigint not null check (source_uid > 0),
  source_message_id text check (source_message_id is null or length(source_message_id) <= 998),
  source_internal_date timestamptz,
  source_size bigint check (source_size is null or source_size >= 0),
  object_key text,
  sha256 char(64) check (sha256 is null or sha256 ~ '^[a-f0-9]{64}$'),
  archived_byte_size bigint check (archived_byte_size is null or archived_byte_size >= 0),
  status text not null default 'discovered'
    check (status in ('discovered', 'downloaded', 'uploaded', 'verified', 'failed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_error_code text check (last_error_code is null or length(last_error_code) <= 80),
  discovered_at timestamptz not null default now(),
  verified_at timestamptz,
  unique (job_id, folder_path, source_uidvalidity, source_uid)
);

create index if not exists bridge_correspondence_archive_items_work_idx
  on private.bridge_correspondence_archive_items (job_id, status, discovered_at);

create index if not exists bridge_correspondence_archive_items_sha_idx
  on private.bridge_correspondence_archive_items (sha256)
  where sha256 is not null;

alter table private.bridge_correspondence_archive_jobs enable row level security;
alter table private.bridge_correspondence_archive_items enable row level security;
revoke all privileges on table private.bridge_correspondence_archive_jobs from public, anon, authenticated;
revoke all privileges on table private.bridge_correspondence_archive_items from public, anon, authenticated;
grant all privileges on table private.bridge_correspondence_archive_jobs to service_role;
grant all privileges on table private.bridge_correspondence_archive_items to service_role;
grant all privileges on table private.bridge_correspondence_archive_jobs to postgres;
grant all privileges on table private.bridge_correspondence_archive_items to postgres;
