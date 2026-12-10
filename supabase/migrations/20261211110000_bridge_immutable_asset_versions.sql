-- Append-only Bridge asset lineage, compatible with the pre-existing
-- technical bridge_asset_versions register used by Testing and Production.
-- Existing asset objects are retained; legacy rows are backfilled as version 1.

alter table public.bridge_assets
  add column if not exists replacement_of_asset_id text,
  add column if not exists content_sha256 text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_assets'::regclass
      and conname = 'bridge_assets_replacement_of_asset_id_fkey'
  ) then
    alter table public.bridge_assets
      add constraint bridge_assets_replacement_of_asset_id_fkey
      foreign key (replacement_of_asset_id)
      references public.bridge_assets(id) on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_assets'::regclass
      and conname = 'bridge_assets_content_sha256_check'
  ) then
    alter table public.bridge_assets
      add constraint bridge_assets_content_sha256_check
      check (content_sha256 is null or content_sha256 ~ '^[a-f0-9]{64}$') not valid;
  end if;
end $$;

create index if not exists bridge_assets_replacement_of_asset_id_idx
  on public.bridge_assets(replacement_of_asset_id);

-- Preserve the existing technical-version columns (asset_group, asset_type,
-- version, s3_key, processing_state, etc.) and extend this same table with the
-- immutable Bridge lineage keys. A second table would split the authoritative
-- asset history and is intentionally not created.
create table if not exists public.bridge_asset_versions (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  asset_group text not null check (asset_group in ('VIDEO','AUDIO','SUBTITLE','ACCESSIBILITY','ARTWORK','DOCUMENT','PROMO')),
  asset_type text not null,
  version integer not null default 1 check (version > 0),
  language text,
  channel_layout text,
  codec text,
  reference_asset_id uuid references public.bridge_asset_versions(id),
  s3_key text not null,
  checksum_sha256 text,
  byte_size bigint,
  technical_metadata jsonb not null default '{}'::jsonb,
  processing_state text not null default 'PROCESSING'
    check (processing_state in ('PROCESSING','PASSED','WARNING','ACTION_REQUIRED','FAILED')),
  created_by text not null,
  created_at timestamptz not null default now()
);

alter table public.bridge_asset_versions
  add column if not exists asset_id text,
  add column if not exists lineage_root_asset_id text,
  add column if not exists version_number integer,
  add column if not exists supersedes_asset_id text,
  add column if not exists replacement_reason text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_asset_versions'::regclass
      and conname = 'bridge_asset_versions_asset_id_fkey'
  ) then
    alter table public.bridge_asset_versions
      add constraint bridge_asset_versions_asset_id_fkey
      foreign key (asset_id) references public.bridge_assets(id) on delete restrict;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_asset_versions'::regclass
      and conname = 'bridge_asset_versions_lineage_root_asset_id_fkey'
  ) then
    alter table public.bridge_asset_versions
      add constraint bridge_asset_versions_lineage_root_asset_id_fkey
      foreign key (lineage_root_asset_id) references public.bridge_assets(id) on delete restrict;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_asset_versions'::regclass
      and conname = 'bridge_asset_versions_supersedes_asset_id_fkey'
  ) then
    alter table public.bridge_asset_versions
      add constraint bridge_asset_versions_supersedes_asset_id_fkey
      foreign key (supersedes_asset_id) references public.bridge_assets(id) on delete restrict;
  end if;
end $$;

create unique index if not exists bridge_asset_versions_asset_id_uidx
  on public.bridge_asset_versions(asset_id) where asset_id is not null;
create unique index if not exists bridge_asset_versions_lineage_version_uidx
  on public.bridge_asset_versions(lineage_root_asset_id, version_number)
  where lineage_root_asset_id is not null and version_number is not null;
create index if not exists bridge_asset_versions_supersedes_asset_id_idx
  on public.bridge_asset_versions(supersedes_asset_id)
  where supersedes_asset_id is not null;

-- Legacy rows become version 1. This is metadata-only: no OCI object is read,
-- moved, renamed, copied or deleted by this backfill.
insert into public.bridge_asset_versions (
  title_id, asset_group, asset_type, version, s3_key, checksum_sha256,
  byte_size, technical_metadata, processing_state, created_by, created_at,
  asset_id, lineage_root_asset_id, version_number
)
select
  a.title_id,
  case
    when a.kind in ('master','screener','trailer') then 'VIDEO'
    when a.kind in ('audio','audio_master') then 'AUDIO'
    when a.kind in ('subtitle','captions','closed_caption') then 'SUBTITLE'
    when a.kind in ('poster','poster_vertical','poster_horizontal','thumbnail') then 'ARTWORK'
    when a.kind in ('promo','promo_video') then 'PROMO'
    when a.kind in ('accessibility','audio_description') then 'ACCESSIBILITY'
    else 'DOCUMENT'
  end,
  a.kind,
  1,
  a.s3_key,
  coalesce(a.content_sha256, a.checksum_sha256, a.sha256),
  a.byte_size,
  jsonb_build_object('legacyBackfill', true, 'assetId', a.id),
  case when coalesce(a.byte_size, 0) > 0 then 'PASSED' else 'PROCESSING' end,
  coalesce(a.created_by, 'system:legacy-backfill'),
  a.created_at,
  a.id,
  a.id,
  1
from public.bridge_assets a
where not exists (
  select 1 from public.bridge_asset_versions v where v.asset_id = a.id
)
on conflict do nothing;

create or replace function public.bridge_asset_versions_append_only()
returns trigger language plpgsql set search_path = ''
as $function$
begin
  raise exception 'Bridge asset version history is append-only';
end;
$function$;

drop trigger if exists bridge_asset_versions_immutable on public.bridge_asset_versions;
create trigger bridge_asset_versions_immutable
before update or delete on public.bridge_asset_versions
for each row execute function public.bridge_asset_versions_append_only();

revoke all on public.bridge_asset_versions from public, anon, authenticated;
revoke all on function public.bridge_asset_versions_append_only() from public, anon, authenticated;
grant select, insert on public.bridge_asset_versions to service_role;
