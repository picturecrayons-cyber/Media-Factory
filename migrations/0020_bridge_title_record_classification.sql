-- Add explicit title classification without inferring or changing existing records.
-- NULL remains UNCLASSIFIED; only an explicit TEST value is hidden from customer workspaces.
alter table public.bridge_titles
  add column if not exists record_classification text
  check (record_classification is null or record_classification in ('CUSTOMER','TEST','UNCLASSIFIED'));

comment on column public.bridge_titles.record_classification is
  'Explicit operational classification. Existing rows remain NULL/UNCLASSIFIED until reviewed; only TEST is excluded from customer workspaces.';
