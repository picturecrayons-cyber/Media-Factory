-- Confidential Bridge review evidence is not owner/buyer-visible.
-- Preserve server-mediated access while exposing each evidence class only to
-- its designated reviewer and internal Admin/Super Admin inspectors.
-- This migration changes policy definitions only; it does not update data.
begin;

do $preflight$
begin
  if to_regprocedure('private.bridge_claim_review_actor_role()') is null then
    raise exception 'Required private review-role helper is missing';
  end if;
end
$preflight$;

drop policy if exists deny_browser_access on public.bridge_qc_cases;
drop policy if exists bridge_qc_cases_title_read on public.bridge_qc_cases;
drop policy if exists bridge_qc_cases_reviewer_read on public.bridge_qc_cases;
create policy bridge_qc_cases_reviewer_read
on public.bridge_qc_cases
for select to authenticated
using (
  private.bridge_claim_review_actor_role() in ('qc_reviewer', 'admin', 'super_admin')
);

drop policy if exists deny_browser_access on public.bridge_legal_cases;
drop policy if exists bridge_legal_cases_title_read on public.bridge_legal_cases;
drop policy if exists bridge_legal_cases_internal_legal_read on public.bridge_legal_cases;
drop policy if exists bridge_legal_cases_reviewer_read on public.bridge_legal_cases;
create policy bridge_legal_cases_reviewer_read
on public.bridge_legal_cases
for select to authenticated
using (
  private.bridge_claim_review_actor_role() in ('legal_reviewer', 'admin', 'super_admin')
);

drop policy if exists deny_browser_access on public.bridge_rights_grants;
drop policy if exists bridge_rights_grants_title_read on public.bridge_rights_grants;
drop policy if exists bridge_rights_grants_reviewer_read on public.bridge_rights_grants;
create policy bridge_rights_grants_reviewer_read
on public.bridge_rights_grants
for select to authenticated
using (
  private.bridge_claim_review_actor_role() in ('legal_reviewer', 'admin', 'super_admin')
);

comment on policy bridge_qc_cases_reviewer_read on public.bridge_qc_cases is
  'QC evidence is visible only to QC Reviewers and internal Admin/Super Admin inspectors.';
comment on policy bridge_legal_cases_reviewer_read on public.bridge_legal_cases is
  'Legal evidence is visible only to Legal Reviewers and internal Admin/Super Admin inspectors.';
comment on policy bridge_rights_grants_reviewer_read on public.bridge_rights_grants is
  'Rights grant evidence is visible only to Legal Reviewers and internal Admin/Super Admin inspectors.';

commit;
