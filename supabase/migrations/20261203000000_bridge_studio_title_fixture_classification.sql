-- Explicit title fixture classification for Studio and DIT visibility.
-- Existing titles remain UNCLASSIFIED until a verified operator classifies a
-- synthetic fixture. This migration does not infer classification from names,
-- status, synopsis, ownership, or title content.
alter table public.bridge_titles
  add column if not exists record_classification text;

update public.bridge_titles
   set record_classification = 'UNCLASSIFIED'
 where record_classification is null;

alter table public.bridge_titles
  alter column record_classification set default 'UNCLASSIFIED';

alter table public.bridge_titles
  alter column record_classification set not null;

do $migration$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.bridge_titles'::regclass
      and conname = 'bridge_titles_record_classification_allowed'
  ) then
    alter table public.bridge_titles
      add constraint bridge_titles_record_classification_allowed
      check (record_classification in ('UNCLASSIFIED', 'TEST'));
  end if;
end
$migration$;

create index if not exists bridge_titles_record_classification_idx
  on public.bridge_titles (record_classification);
