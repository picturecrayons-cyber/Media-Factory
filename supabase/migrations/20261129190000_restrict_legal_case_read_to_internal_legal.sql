-- Restrict legal case evidence and reviewer decisions to authorized internal Legal staff.
-- Creator, Studio, Buyer and Investor accounts must not read legal evidence,
-- even when they can read the associated title.
drop policy if exists bridge_legal_cases_title_read
  on public.bridge_legal_cases;

drop policy if exists bridge_legal_cases_internal_legal_read
  on public.bridge_legal_cases;

create policy bridge_legal_cases_internal_legal_read
  on public.bridge_legal_cases
  for select
  to authenticated
  using (
    private.bridge_current_internal_role() in (
      'legal_reviewer',
      'admin',
      'super_admin'
    )
  );
