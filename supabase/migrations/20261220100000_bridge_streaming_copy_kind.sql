-- Streaming copy asset kind (0-cost smooth Loop playback, 2026-12-20):
-- a smaller full-film rendition the owner uploads; Loop playback prefers
-- it over the heavy master. No paid transcoding service.
alter table public.bridge_assets
  drop constraint if exists bridge_assets_kind_chk;

alter table public.bridge_assets
  add constraint bridge_assets_kind_chk
  check (
    kind = any (
      array[
        'poster'::text,
        'poster_vertical'::text,
        'poster_horizontal'::text,
        'backdrop_horizontal'::text,
        'thumbnail'::text,
        'screener'::text,
        'trailer'::text,
        'master'::text,
        'streaming_copy'::text,
        'subtitle'::text,
        'technical'::text,
        'censor_certificate'::text
      ]
    )
  ) not valid;
