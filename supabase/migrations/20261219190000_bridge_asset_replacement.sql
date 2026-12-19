-- Super Admin asset replacement: archive old trailer / vertical poster
-- (record only; storage object retained) and ask owner for a fresh upload.
alter table public.bridge_assets add column if not exists archived_at timestamptz;
alter table public.bridge_assets add column if not exists archived_by text;
alter table public.bridge_assets add column if not exists archive_reason text;
create index if not exists bridge_assets_archived_at_idx on public.bridge_assets (archived_at) where archived_at is not null;
