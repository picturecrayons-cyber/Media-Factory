# Testing security reconciliation candidate — 2026-12-05

**Status:** Source-only candidate. Not applied to Testing or Production.

## Scope

The candidate SQL in `supabase/testing-candidate-migrations/20261205090000_testing_rls_policy_security_reconciliation.sql` addresses the exact live Testing findings:

1. Align `bridge_profiles_self_select` with Production's identity-link predicate.
2. Align `bridge_buyer_title_access_self_select` with Production's identity-link predicate.
3. Align `bridge_delivery_jobs_internal_only` with Production's `private.bridge_is_internal()` check.
4. Remove redundant permissive `USING(false)` policies from `bridge_legal_cases` and `loop_watch_progress`. They do not deny access when another permissive policy grants it; absent policies continue to deny anon by default.
5. Combine the two existing `bridge_titles` SELECT allow predicates into one OR-combined policy, preserving both authorized-title and verified-claim-owner access.
6. Revoke direct EXECUTE from `PUBLIC`, `anon`, `authenticated`, and `service_role` on the trigger-only `private.guard_independent_title_claim_decision()`; retain the database-owner role's EXECUTE privilege.

## Expected outcome

- The five Testing Multiple Permissive Policies warnings should be eliminated without weakening the effective allow predicates.
- Three named Testing policies should match the Production security contract.
- The trigger-only function should no longer be directly callable by browser or service roles.
- No row data is changed.

## Explicitly out of scope

- No Production SQL.
- No data copying or backfill.
- No Loop UUID/TEXT conversion.
- No rights, QC, legal approval, publication, payment, or entitlement state changes.
- Leaked Password Protection cannot be enabled by SQL migration. It is a Supabase Auth project setting and is currently reported disabled in both projects; verify plan eligibility and enable separately in the Auth dashboard before certification.

## Required validation before applying to Testing

1. Replay this exact SQL on a disposable database based on the verified Testing schema.
2. Confirm the Testing role resolver is available; the candidate creates the Production-compatible `private.bridge_is_internal()` wrapper using the verified `private.bridge_claim_review_actor_role()` helper. Run Supabase security/performance advisors and confirm the five Multiple Permissive Policy findings are gone.
3. Verify the effective predicates and table grants by catalog read-back.
4. Run authenticated Creator, Studio, Legal Reviewer, Admin and Super Admin E2E, especially profile reads, buyer access reads, delivery job access, title claims and watch-progress ownership.
5. Confirm existing trigger execution still succeeds after direct EXECUTE revocation.
6. Obtain independent security review.

Only after those gates pass may this candidate be promoted into the active Testing migration stream. It must not be copied into Production until the broader schema and migration reconciliation is complete.
