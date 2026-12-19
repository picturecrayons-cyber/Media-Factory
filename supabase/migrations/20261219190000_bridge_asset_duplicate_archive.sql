-- Reversible duplicate-master archive (Abijith, 2026-12-19).
-- Archiving marks the asset record and hides it from asset lists; the
-- storage object is retained so Restore can bring the master back.
-- Physical deletion is a separate, later decision — never automatic.
alter table public.bridge_assets
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by text,
  add column if not exists archive_reason text,
  add column if not exists duplicate_of_asset_id text;

create index if not exists bridge_assets_archived_idx
  on public.bridge_assets (archived_at)
  where archived_at is not null;

comment on column public.bridge_assets.archived_at is
  'Set when an exact duplicate master is archived (reversible). Storage object retained until a separate purge decision.';
comment on column public.bridge_assets.duplicate_of_asset_id is
  'Kept master asset this archived duplicate was verified identical to (same byte size + storage checksum/ETag).';
