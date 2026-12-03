-- Reversible, audited archival for abandoned DRAFT title records.
-- Never deletes title rows, evidence, audit history, or OCI objects.
begin;

alter table public.bridge_titles
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by text references public.bridge_profiles(user_id) on delete restrict;

alter table public.bridge_titles
  drop constraint if exists bridge_titles_archive_actor_pair;
alter table public.bridge_titles
  add constraint bridge_titles_archive_actor_pair
  check ((archived_at is null) = (archived_by is null));

create index if not exists bridge_titles_active_updated_idx
  on public.bridge_titles(updated_at desc)
  where archived_at is null;

commit;
