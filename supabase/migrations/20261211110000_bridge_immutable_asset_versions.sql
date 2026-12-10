-- Append-only Bridge asset lineage. The existing bridge_asset_versions table
-- remains the technical media-version register and is intentionally untouched.
-- Legacy Bridge asset rows are recorded as version 1 without touching OCI objects.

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

create table if not exists public.bridge_asset_lineage (
  id uuid primary key default gen_random_uuid(),
  asset_id text not null unique
    references public.bridge_assets(id) on delete restrict,
  lineage_root_asset_id text not null
    references public.bridge_assets(id) on delete restrict,
  version_number integer not null check (version_number > 0),
  supersedes_asset_id text
    references public.bridge_assets(id) on delete restrict,
  replacement_reason text,
  created_by text,
  created_at timestamptz not null default now(),
  constraint bridge_asset_lineage_no_self_supersede
    check (supersedes_asset_id is null or supersedes_asset_id <> asset_id),
  constraint bridge_asset_lineage_root_version_uidx
    unique (lineage_root_asset_id, version_number)
);

-- The table is in the exposed public schema; service_role is the only granted
-- API role and bypasses RLS. Keep RLS enabled as defense in depth.
alter table public.bridge_asset_lineage enable row level security;

create index if not exists bridge_asset_lineage_supersedes_idx
  on public.bridge_asset_lineage(supersedes_asset_id)
  where supersedes_asset_id is not null;

-- Each existing Bridge asset starts its own immutable lineage at version 1.
-- This is metadata-only: no OCI object is read, moved, renamed, copied or deleted.
insert into public.bridge_asset_lineage
  (asset_id, lineage_root_asset_id, version_number, supersedes_asset_id, replacement_reason, created_by, created_at)
select a.id, a.id, 1, null, null, a.created_by, a.created_at
from public.bridge_assets a
on conflict (asset_id) do nothing;

create or replace function public.bridge_asset_lineage_append_only()
returns trigger language plpgsql set search_path = ''
as $function$
begin
  raise exception 'Bridge asset lineage is append-only';
end;
$function$;

drop trigger if exists bridge_asset_lineage_immutable on public.bridge_asset_lineage;
create trigger bridge_asset_lineage_immutable
before update or delete on public.bridge_asset_lineage
for each row execute function public.bridge_asset_lineage_append_only();

revoke all on public.bridge_asset_lineage from public, anon, authenticated;
revoke all on function public.bridge_asset_lineage_append_only() from public, anon, authenticated;
grant select, insert on public.bridge_asset_lineage to service_role;
