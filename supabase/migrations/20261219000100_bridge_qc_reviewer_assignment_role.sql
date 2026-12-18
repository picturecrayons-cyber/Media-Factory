-- Allow the QC reviewer role on title-scoped operational assignments.
-- Authorization remains server-side and requires an active assignment plus QC_REVIEW title state.
alter table public.bridge_title_operational_assignments
  drop constraint if exists bridge_title_operational_assignments_assignment_role_check;

alter table public.bridge_title_operational_assignments
  add constraint bridge_title_operational_assignments_assignment_role_check
  check (assignment_role in ('TITLE_READER', 'TITLE_METADATA_EDITOR', 'QC_REVIEWER'));
