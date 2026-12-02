-- Store the proposed commercial license term separately from the creator's existing rights window.
-- Five years is the minimum default proposal; it does not attest to ownership or rights validity.
alter table public.bridge_title_submission_intake
  add column if not exists proposed_license_term_years smallint not null default 5;

alter table public.bridge_title_submission_intake
  drop constraint if exists bridge_submission_license_term_min_chk;

alter table public.bridge_title_submission_intake
  add constraint bridge_submission_license_term_min_chk
  check (proposed_license_term_years >= 5 and proposed_license_term_years <= 30);
