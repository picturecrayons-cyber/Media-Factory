-- New licence rows must always carry the parent Master Agreement and title Schedule.
-- NOT VALID preserves historical rows for explicit reconciliation while enforcing all new writes.
alter table public.bridge_title_licenses
  add constraint bridge_title_licenses_require_agreement_schedule
  check (master_agreement_id is not null and agreement_schedule_id is not null) not valid;
