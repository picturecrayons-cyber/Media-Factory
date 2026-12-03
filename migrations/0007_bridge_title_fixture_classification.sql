-- Mirror the Supabase classification migration for app, local and PGlite schema replay.
-- Existing records remain UNCLASSIFIED; no title is inferred to be a synthetic fixture.
alter table bridge_titles
  add column if not exists record_classification text;

update bridge_titles
   set record_classification = 'UNCLASSIFIED'
 where record_classification is null;

alter table bridge_titles
  alter column record_classification set default 'UNCLASSIFIED';

alter table bridge_titles
  alter column record_classification set not null;

do $migration$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'bridge_titles'::regclass
      and conname = 'bridge_titles_record_classification_allowed'
  ) then
    alter table bridge_titles
      add constraint bridge_titles_record_classification_allowed
      check (record_classification in ('UNCLASSIFIED', 'TEST'));
  end if;
end
$migration$;

create index if not exists bridge_titles_record_classification_idx
  on bridge_titles (record_classification);
