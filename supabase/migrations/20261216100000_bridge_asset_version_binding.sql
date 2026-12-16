-- Bridge asset-to-version binding.
-- Additive only: existing asset rows remain unbound until their original OCI
-- object is verified and a matching immutable bridge_asset_versions row exists.

alter table public.bridge_assets
  add column if not exists asset_version_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'bridge_assets_asset_version_id_fkey'
      and conrelid = 'public.bridge_assets'::regclass
  ) then
    alter table public.bridge_assets
      add constraint bridge_assets_asset_version_id_fkey
      foreign key (asset_version_id)
      references public.bridge_asset_versions(id)
      on delete set null;
  end if;
end
$$;

create index if not exists bridge_assets_asset_version_id_idx
  on public.bridge_assets(asset_version_id)
  where asset_version_id is not null;
