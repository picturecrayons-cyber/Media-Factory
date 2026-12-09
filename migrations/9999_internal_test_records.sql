-- Isolate internal test titles without deleting records or storage references.
begin;

alter table public.bridge_titles
  add column if not exists is_internal_test boolean not null default false;

comment on column public.bridge_titles.is_internal_test is
  'Explicit administrative classification for internal/test-only titles. Does not alter ownership, rights, QC, legal, publication, or asset records.';

update public.bridge_titles
set is_internal_test = true
where id in (
  'bridge-oci-e2e-7be3ab166df28709',
  '6780261a11a08d91eff591d3e45a9e7b',
  '518bf0368deafaae8c480e637a0753ff',
  'd8c1d183d047835e96ebdc5b3df35613',
  'ef7beeb5944445286c73294a0f3edfed',
  'a673f4f59841d7fdb1f2c9b373a7ba91',
  '4b6fa1e61c4268dcea5ea0865295088b',
  '43d183d2da9e0c673df9c85d2db11d46',
  '7f6265b66013abe582dc5e16aabe7b15',
  'e9e400c8263f30d01fadb975aa8df38b'
);

create index if not exists bridge_titles_internal_test_active_idx
  on public.bridge_titles (updated_at desc)
  where is_internal_test = true;

commit;
