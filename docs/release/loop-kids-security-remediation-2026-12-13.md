# Loop Kids Preview Security Remediation — 13 December 2026

## Release posture

- Production remains **HOLD / NOT CERTIFIED / NO-GO**.
- This work is isolated to `fix/loop-kids-security-csp-parent-pin-20261213`, based on the Loop Kids feature branch.
- No Production database, auth setting, object, email, payment, film right, title status, Bridge publication, or release gate was changed.
- This patch is not a production release approval.

## Findings confirmed before implementation

1. The Kids profile application code exposed the legacy `loop_profiles.pin` value to callers, initialized profile PINs to `0000`, and allowed profile switching without verifying a parent PIN.
2. The Testing DB has a server-only `loop_parental_controls` table containing `pin_hash`, `pin_salt`, `failed_attempts`, and `locked_until`. RLS denies anon/authenticated access, and table grants are revoked from client roles.
3. The Testing DB does not contain `loop_profiles`. This blocks a realistic end-to-end test of the existing profile branch against Testing until schema reconciliation is reviewed.
4. Vercel Preview builds were generated for this branch, but Supabase Preview integration is skipped because the branch is not linked to a Supabase Preview DB. No fallback to Production was attempted.

## Code changes

- Remove PIN fields from the profile response/type.
- Use a server-only account-level parental control record for PIN setup and verification.
- Derive PIN digests with PBKDF2-SHA256 and a per-account random salt; compare fixed-length digests with a constant-time comparison.
- Require a configured PIN before Kids profile creation.
- Require a verified parental PIN when activating a Kids profile.
- Scope all profile reads and mutations by the verified Supabase Auth user ID.
- Add a 5-failure / 15-minute lockout path.
- Add regression tests for PIN format, salt uniqueness, correct/wrong PIN verification, and malformed stored digest rejection.
- Add baseline response-security headers including Content-Security-Policy, frame denial, nosniff, HSTS, Referrer-Policy and Permissions-Policy. CSP allows the existing app's inline bundle/runtime, Vercel analytics, Google Fonts and the app-builder branding script; this is a restrictive starting policy, not a substitute for a nonce-based CSP review.

## Mandatory verification still outstanding

- Reconcile `loop_profiles` storage/schema with the active Testing DB without changing Production.
- Review and test PIN setup/change transaction locking, failed-attempt concurrency, and lockout expiry. Current code paths must be reviewed before use with a real account.
- Confirm the product UI calls `setParentalPin`, supplies `parentalPin` to the Kids profile switch, and handles failure reasons.
- Run exact-head CI (build, typecheck, lint, tests, migration replay and secret scan).
- Verify CSP in a browser on Preview, including scripts, fonts, analytics, media, and OAuth/auth flows.
- Run authenticated Preview tests using two distinct test accounts: cross-account profile isolation, PIN required, correct PIN allowed, incorrect PIN denied, and lockout enforced.
- Obtain independent security review from an authorized reviewer. The author cannot self-certify independent review.

## Result

**Implementation branch created; Preview verification and certification remain blocked. Production remains untouched.**
