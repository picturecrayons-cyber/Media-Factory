# Crayons Bridge — Four-Segment Security Pre-Review

Status: internal pre-review only; independent security sign-off is still required.
Scope: PR #1174 tenant context, Buyer deal scoping, Investor portfolio/agreement/title scoping, Testing database controls.

## Findings verified in Testing

- The Buyer and Investor organization-scope migration was applied only to Testing after the exact-head migration replay and PostgreSQL workflow checks passed.
- The three new tenant columns and three indexes were read back successfully.
- All three commercial tables have RLS enabled.
- Restrictive `bridge_four_segment_deny_browser` policies deny all operations to `anon` and `authenticated` on the three server-only commercial tables.
- No `PUBLIC`, `anon` or `authenticated` table grants were found on those three tables.
- The Supabase security advisor reports 15 public tables with RLS enabled and no policies. A grant check confirmed that none of those tables grants SELECT to `anon` or `authenticated`; `service_role` has the expected server-side access. These findings do not indicate browser access, but should remain in periodic review.
- Existing Testing organization classifications were preserved: Crayons Bridge and StreamVista OPC Pvt Ltd remain `studio`. No memberships, deals, agreements or investor records were created or reassigned.

## Code review corrections made

1. Investor portfolio listing previously selected only records assigned to the individual Investor user. It now also selects records assigned to the authenticated Investor organization and applies the same exact-tenant authorization helper before returning them.
2. Investor title-detail lookup previously omitted agreements assigned to an individual Investor. It now checks both individual-user assignments and exact Investor-organization assignments.
3. Added a regression test for exact Investor organization portfolio isolation.

These changes are committed to the existing PR branch. The new exact-head CI run must pass before treating these corrections as verified.

## Outstanding security items

- Supabase Auth leaked-password protection is disabled. The Testing security advisor reports this as a warning. Enable it through the Auth security settings after confirming the desired password policy; it was not changed during this review.
- Genuine authenticated Buyer organization tests remain blocked: the existing Buyer profile has no active Buyer organization membership.
- Genuine authenticated Investor tests remain blocked: Testing has no Investor profile or Investor organization.
- A dedicated QC Reviewer profile is not present. Legal Reviewer and Super Admin profiles are present.
- No live authenticated cross-tenant E2E evidence was obtained in this pass.
- An independent reviewer who is separate from the implementation author must review the code, database access model and test evidence and record a formal sign-off.

## Conclusion

The Testing database controls reviewed here are fail-closed for browser roles. This is not a completed independent security review and is not Production certification. Do not merge PR #1174 or promote it to Production until the outstanding identity, authenticated E2E, password-protection and independent-review gates are closed.
