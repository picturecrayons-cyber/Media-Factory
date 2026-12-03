-- Keep Studio and DIT record classification consistent across Testing and Production.
-- Existing Production records remain UNCLASSIFIED until an authorized review explicitly classifies them.
alter table public.bridge_titles
  add column if not exists record_classification text not null default 'UNCLASSIFIED';

alter table public.bridge_titles
  drop constraint if exists bridge_titles_record_classification_allowed;

alter table public.bridge_titles
  drop constraint if exists bridge_titles_record_classification_check;

alter table public.bridge_titles
  add constraint bridge_titles_record_classification_check
  check (record_classification in ('PRODUCTION', 'TEST', 'LEGACY', 'UNCLASSIFIED'));
