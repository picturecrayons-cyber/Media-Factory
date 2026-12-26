-- Allow high-resolution source masters for paid proxy/mastering jobs.
-- Existing output assets retain their current 1 GiB limit.
-- Applied only to the isolated Testing project with the processing worker rollout.

alter table public.streamvista_project_assets
  drop constraint if exists streamvista_project_assets_byte_size_check;

alter table public.streamvista_project_assets
  add constraint streamvista_project_assets_byte_size_check
  check (
    byte_size >= 1
    and (
      (asset_role='source' and byte_size <= 10737418240)
      or
      (asset_role='output' and byte_size <= 1073741824)
    )
  );
