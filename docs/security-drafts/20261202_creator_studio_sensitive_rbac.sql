-- Review-only migration draft for Creator/Studio sensitive-data isolation.
-- This file is intentionally outside supabase/migrations/ until generated with
-- `supabase migration new` and reviewed against the canonical migration ledger.
-- NEVER apply directly to Production. Production remains READ-ONLY / HOLD.
--
-- Bridge identity is resolved by bridge_current_internal_role(), which uses
-- the existing Bridge profile + Supabase identity-link binding. Do not replace
-- this with auth.jwt() user_metadata or a raw title-owner predicate.

drop policy if exists bridge_rights_grants_title_read on public.bridge_rights_grants;
create policy bridge_rights_grants_authorized_internal_read
on public.bridge_rights_grants
for select
to authenticated
using (
  public.bridge_current_internal_role() in ('legal_reviewer', 'admin', 'super_admin')
);

drop policy if exists bridge_legal_cases_title_read on public.bridge_legal_cases;
create policy bridge_legal_cases_authorized_internal_read
on public.bridge_legal_cases
for select
to authenticated
using (
  public.bridge_current_internal_role() in ('legal_reviewer', 'admin', 'super_admin')
);
