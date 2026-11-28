-- Reversible Bridge title archive. No title, asset, or object is deleted.
alter table public.bridge_titles
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by text;

create index if not exists bridge_titles_archived_at_idx
  on public.bridge_titles (archived_at, updated_at desc)
  where archived_at is not null;

comment on column public.bridge_titles.archived_at is
  'Soft-archive timestamp. Archived title records and linked evidence are retained.';
comment on column public.bridge_titles.archived_by is
  'Bridge profile user_id that archived the title; retained for audit context.';
