-- Reversible title archive (test/internal clutter). Never deletes rows.
alter table public.bridge_titles add column if not exists archived_at timestamptz;
alter table public.bridge_titles add column if not exists archived_by text;
create index if not exists bridge_titles_archived_at_idx on public.bridge_titles (archived_at) where archived_at is not null;
