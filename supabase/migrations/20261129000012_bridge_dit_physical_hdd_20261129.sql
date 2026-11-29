-- Physical HDD verification replaces the former second OCI Recovery copy.
create table if not exists bridge_dit_hdd_verifications (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique references bridge_dit_ingest_sessions(id) on delete cascade,
  copy_root text not null check (length(trim(copy_root)) > 0),
  manifest_sha256 char(64) not null check (manifest_sha256 ~ '^[a-f0-9]{64}$'),
  file_count integer not null check (file_count > 0),
  total_bytes bigint not null check (total_bytes >= 0),
  verified boolean not null default false,
  created_by text not null references bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now()
);
create index if not exists bridge_dit_hdd_verifications_session_idx on bridge_dit_hdd_verifications(session_id);
alter table bridge_dit_hdd_verifications enable row level security;
revoke all privileges on table bridge_dit_hdd_verifications from public, anon, authenticated;
