-- Clean 16:9 backdrop (no baked text) as its own asset kind, separate from
-- poster_horizontal (title poster). Loop hero/modal use backdrop only.
alter table public.bridge_assets drop constraint if exists bridge_assets_kind_chk;
alter table public.bridge_assets add constraint bridge_assets_kind_chk check (
  kind = any (array['poster','poster_vertical','poster_horizontal','backdrop_horizontal','thumbnail','screener','master','subtitle','technical','censor_certificate'])
);
create index if not exists bridge_assets_kind_idx on public.bridge_assets (kind);
