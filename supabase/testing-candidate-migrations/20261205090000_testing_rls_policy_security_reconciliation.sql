-- Testing-only security reconciliation candidate.
-- This file is deliberately outside supabase/migrations/ and MUST NOT be
-- applied to Production. It aligns three Testing policies to the verified
-- Production identity/internal-role contract and removes redundant permissive
-- deny policies without changing the effective allow predicates.
--
-- Preconditions:
--   * Apply only to the isolated Testing database after review.
--   * Confirm bridge_loop_identity_links and private.bridge_claim_review_actor_role exist.
--   * Run Creator, Studio, Legal Reviewer, Admin and Super Admin role-isolation E2E.
--
-- No user/title/rights/payment/entitlement rows are inserted, updated or deleted.

begin;

-- Match the Production identity-link rule. Admin access to these rows must use
-- the verified server-side admin endpoints, not a broad browser RLS exception.
drop policy if exists bridge_profiles_self_select on public.bridge_profiles;
create policy bridge_profiles_self_select
  on public.bridge_profiles
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.bridge_loop_identity_links as l
      where l.auth_user_id = (select auth.uid())
        and l.bridge_user_id = bridge_profiles.user_id
    )
  );

drop policy if exists bridge_buyer_title_access_self_select on public.bridge_buyer_title_access;
create policy bridge_buyer_title_access_self_select
  on public.bridge_buyer_title_access
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.bridge_loop_identity_links as l
      where l.auth_user_id = (select auth.uid())
        and l.bridge_user_id = bridge_buyer_title_access.buyer_user_id
    )
  );

-- Testing has the verified role resolver but not Production's private helper.
-- Recreate the same narrow helper contract locally, with a fixed search_path.
create or replace function private.bridge_is_internal()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    private.bridge_claim_review_actor_role() = any (
      array['viewer','qc_reviewer','legal_reviewer','finance','admin','super_admin']::text[]
    ),
    false
  );
$function$;

revoke all privileges on function private.bridge_is_internal() from public, anon;
grant execute on function private.bridge_is_internal() to authenticated, service_role;

-- Match the verified Production internal-role helper.
drop policy if exists bridge_delivery_jobs_internal_only on public.bridge_delivery_jobs;
create policy bridge_delivery_jobs_internal_only
  on public.bridge_delivery_jobs
  for all
  to authenticated
  using ((select private.bridge_is_internal()))
  with check ((select private.bridge_is_internal()));

-- A permissive USING(false) policy does not deny access when another
-- permissive policy grants it (policies are OR-combined). Removing these
-- redundant false policies preserves default-deny for anon and leaves the
-- explicit authenticated owner/internal allow policies in force.
drop policy if exists deny_browser_access on public.bridge_legal_cases;
drop policy if exists deny_browser_access on public.loop_watch_progress;

-- Preserve the union of both existing SELECT predicates as one policy.
drop policy if exists bridge_titles_verified_claim_owner_select on public.bridge_titles;
drop policy if exists bridge_titles_authorized_select on public.bridge_titles;
create policy bridge_titles_authorized_select
  on public.bridge_titles
  for select
  to authenticated
  using (
    bridge_private.can_read_title(id)
    or private.bridge_has_verified_title_claim(id)
  );

-- Trigger functions are invoked by their attached triggers; browser/service
-- roles do not need direct EXECUTE access. Keep the migration owner able to
-- manage the trigger function.
revoke all privileges
  on function private.guard_independent_title_claim_decision()
  from public, anon, authenticated, service_role;
grant execute
  on function private.guard_independent_title_claim_decision()
  to postgres;

commit;
