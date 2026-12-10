-- Immutable Bridge asset version lineage. Existing asset rows become version 1;
-- replacements are new asset rows and never overwrite or delete prior OCI objects.
alter table public.bridge_assets
  add column if not exists replacement_of_asset_id text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='bridge_assets_replacement_of_asset_id_fkey') then
    alter table public.bridge_assets
      add constraint bridge_assets_replacement_of_asset_id_fkey
      foreign key (replacement_of_asset_id) references public.bridge_assets(id) on delete restrict;
  end if;
end $$;

create index if not exists bridge_assets_replacement_of_asset_id_idx
  on public.bridge_assets(replacement_of_asset_id);

create table if not exists public.bridge_asset_versions (
  id uuid primary key default gen_random_uuid(),
  asset_id text not null unique references public.bridge_assets(id) on delete restrict,
  lineage_root_asset_id text not null references public.bridge_assets(id) on delete restrict,
  version_number integer not null check (version_number > 0),
  supersedes_asset_id text references public.bridge_assets(id) on delete restrict,
  replacement_reason text,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint bridge_asset_versions_lineage_version_uidx unique (lineage_root_asset_id, version_number),
  constraint bridge_asset_versions_no_self_supersede check (supersedes_asset_id is null or supersedes_asset_id <> asset_id)
);

insert into public.bridge_asset_versions
  (asset_id, lineage_root_asset_id, version_number, supersedes_asset_id, replacement_reason, created_by, created_at)
select a.id, a.id, 1, null, null, a.created_by, a.created_at
from public.bridge_assets a
on conflict (asset_id) do nothing;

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

-- SHA-256 for Bridge-sealed objects, including uploads that did not originate in DIT.
-- Kept separate from DIT provenance fields because a content digest alone is not
-- proof of an ingest-session/object association.
alter table public.bridge_assets
  add column if not exists content_sha256 text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='bridge_assets_content_sha256_check') then
    alter table public.bridge_assets
      add constraint bridge_assets_content_sha256_check
      check (content_sha256 is null or content_sha256 ~ '^[a-f0-9]{64}$') not valid;
  end if;
end $$;
