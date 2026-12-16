# Crayons Bridge Production Readiness Evidence Register — 2026-12-16

## Decision rule
Production is **HOLD / NOT CERTIFIED** until every applicable gate is evidenced on the exact release candidate. CI or Preview deployment success alone is not certification. Preserve existing Production title, ownership, rights, QC, Legal, licence, payment, entitlement, delivery and publication records. Bridge remains the publication authority; Loop is a delivery surface.

Status meanings: PASS = current exact-scope evidence verified; FAIL = concrete check failed; BLOCKED = prerequisite prevents meaningful check; NOT VERIFIED = insufficient current evidence.

## Current evidence matrix

| Area | Status | Evidence / blocker |
|---|---|---|
| Creator title realtime refresh | NOT VERIFIED | Initial client invalidation hook added in PR #1260; authenticated event delivery not tested. |
| Super Admin title realtime refresh | NOT VERIFIED | Initial query invalidation wiring added in PR #1260; role-scoped E2E not tested. |
| Buyer catalogue realtime refresh | NOT VERIFIED | Initial query invalidation wiring added in PR #1260; approved-catalogue authorization E2E not tested. |
| Preview application runtime | FAIL | PR #1260 Preview / and /creator returned HTTP 500. Vercel runtime error identifies missing branch-specific BRIDGE_DATABASE_TARGET=staging; fail-closed guard refuses Production fallback. |
| Preview Testing DB binding | BLOCKED | No variables scoped to branch feat/production-live-integration-certification-20261216 were returned. No Testing DATABASE_URL is configured for this branch. |
| Supabase Preview migration | BLOCKED | Supabase GitHub check reports this branch is not associated with a Supabase Preview branch; migration was not applied. |
| PR #1242 Loop publication evidence gates | NOT VERIFIED | PR description reports exact-head CI, PostgreSQL, migration replay and Preview deployments PASS; authenticated Owner / independent Legal / separate Super Admin E2E and public route smoke remain NOT VERIFIED. |
| PR #1248 protected HLS resource registry | NOT VERIFIED | PR description reports exact-head CI, PostgreSQL, migration replay and local replay PASS; actual Testing OCI Primary/Recovery upload, read-back, protected HLS playback and multi-role E2E remain NOT VERIFIED. |
| PR #1215 combined Bridge→Loop Primary/Recovery | BLOCKED | PR remains Draft, unmergeable; combined exact-head CI/migration/PostgreSQL and authenticated Preview/public playback not verified. |
| Buyer Marketplace / Deal Room | NOT VERIFIED | PR #1232 remains Draft and unmergeable; exact-head CI/migration after latest changes and authenticated Creator/Studio/Buyer/Admin E2E not verified. Enquiry/quotation must not create a licence or entitlement. |
| Sales Centre / commercial workflow | BLOCKED | PR #1249 exact-head Scope A PostgreSQL PASS, but exact-head CI queued and Preview routes /, /login, /sales returned HTTP 500 due missing branch-specific Preview environment. Hostinger webhooks are paused; inbound delivery and SMTP are NOT VERIFIED. |
| Studio membership / separated review duties | NOT VERIFIED | PR #1247 current-head CI and Scope A were queued in its latest evidence; authenticated real-user role and cross-organization E2E NOT VERIFIED. |
| Public SaaS / organization RBAC | NOT VERIFIED | PR #1243 remains Draft; current-head CI and authenticated multi-user E2E not verified. |
| Least-privilege table grants | NOT VERIFIED | PR #1231 reports a prior Production ACL correction was applied and post-write snapshot verified, but candidate migration filename differs from Production ledger version. Reconcile before any further migration. |
| Canonical migration source | NOT VERIFIED | PR #1240 proposes reconciling 108 canonical Production migration entries; Testing migration history has additional Testing-only entries. Exact-head replay/review and source/ledger reconciliation required before release. |
| TOTP / AAL2 | NOT VERIFIED | Founder authentication and assurance-level evidence not supplied in current verification. |
| Independent security review | BLOCKED | No independent reviewer sign-off evidence inspected. |
| Production leaked-password protection | FAIL | Supabase Security Advisor evidence recorded in PR #1247/#1249 says Leaked Password Protection is disabled. Supported Auth settings change and independent verification remain outstanding. |
| Cross-role / cross-tenant isolation | NOT VERIFIED | Disposable database assertions exist on some PRs; full authenticated multi-user E2E remains outstanding. |
| Private document access | NOT VERIFIED | Code and database policy candidates exist; independent Legal/Owner/Super Admin session tests remain outstanding. |
| OCI Primary/Recovery | NOT VERIFIED | No fresh real Testing object upload/read-back/ETag/checksum evidence inspected in this pass. |
| Razorpay | NOT VERIFIED | Test Mode end-to-end capture, webhook idempotency, refund and ledger reconciliation not evidenced here. |
| Hostinger SMTP / OTP / inbound webhooks | BLOCKED | Existing four Hostinger webhooks reported paused in PR #1249; branch-scoped SMTP credentials and delivery tests not verified. |
| Finance settlement | NOT VERIFIED | No end-to-end captured payment → licence entitlement → delivery acceptance → settlement reconciliation evidence inspected. |
| Production data preservation | PASS (scope boundary only) | This work session made no Production DB/schema/secret/settings/title/rights/payment/publication changes. This is not a claim that all historic Production state has been independently re-audited. |
| Production certification | BLOCKED | Multiple blocking and not-verified gates above remain open. |

## Immediate dependency order

1. Configure branch-scoped Preview values for the current PR using only the isolated Testing Supabase project: explicit database target, Testing Supabase URL/publishable key, and valid Testing-only PostgreSQL connection. Do not copy or use Production credentials.
2. Associate the branch with the intended Supabase Preview/Testing branch, or run the migration only against an independently confirmed disposable Testing database. Capture exact migration replay evidence.
3. Fix Preview runtime, then run authenticated Creator, Studio, Super Admin, Legal, QC, Buyer and Finance tests using separate identities, including negative cross-role and cross-tenant cases.
4. Reconcile existing publication/HLS PRs and prove synthetic test title package upload, Primary/Recovery checksum/read-back, protected HLS delivery and deny cases. Do not use real titles or grant publication as test fixtures.
5. Complete Buyer enquiry → quotation → Deal Room → executed licence → payment/entitlement → delivery acceptance → invoice/settlement with isolated test records.
6. Complete Founder TOTP/AAL2, independent security review, RLS/grant review, private-document access checks and supported Production Auth password-security remediation with separate change control.
7. Capture exact-head CI, migration replay, Preview runtime, E2E, OCI, payment, SMTP/webhook and rollback evidence. Obtain Founder release approval before Production promotion.

## Production safety

No Production migration, setting, secret, title record, ownership, rights grant, QC/Legal decision, licence, payment, entitlement, delivery, Loop publication or playback authorization was changed by this evidence-register update. Do not merge or deploy this candidate while any release-critical gate is FAIL, BLOCKED or NOT VERIFIED.

## Testing migration, Realtime and role-isolation verification — 2026-12-16 09:42 UTC

### Testing database migration and publication
- Testing project `jbymleftneggcgutlcqu` is ACTIVE_HEALTHY (PostgreSQL 17.11).
- Applied the additive, idempotent title Realtime publication migration to Testing only. The database recorded it as version `20261216093629`, name `bridge_titles_realtime_publication`.
- Confirmed `public.bridge_titles` is now a member of `supabase_realtime`.
- Confirmed RLS remains enabled on `public.bridge_titles` and its two existing policies remain present. No RLS policy or grant was broadened.
- Renamed the Preview migration source to the exact applied version `20261216093629_bridge_titles_realtime_publication.sql` and updated the isolated replay allowlist; removed the superseded `20261216100000` filename to prevent migration-history drift.
- Exact-head commit: `49815d7e6496be60f321c6c9ec050cf05d78e648`.
- GitHub CI run #10400: gate PASS, workflow-postgres PASS, isolated Supabase migration replay PASS. Scope A PostgreSQL run #6292: PASS.
- Vercel Preview deployment `dpl_47dUsfefnqYYJSfSng6eQwyYkkvu`: READY. Preview `/`, `/cms?tab=publishing`, and `/creator` return HTTP 200. No Preview runtime error/fatal logs were returned for this deployment.

### Supabase linked migration-branch status — still BLOCKED
- Supabase branch metadata continues to report the sole `main` branch as `MIGRATIONS_FAILED`, with its metadata timestamps unchanged since 2026-10-31.
- The Testing database itself is healthy, accepts SQL, records the latest migrations, and the Realtime migration above applied successfully. No current PostgreSQL migration error was found in the latest log review.
- The Supabase project dashboard reports no separate development branches. The failing entry is the default/main project branch, not an isolated disposable branch.
- Do not call reset/rebase on this default branch as a workaround: reset can discard untracked schema/data, and rebase is not appropriate for the primary project. The connector exposes no current failure detail or safe repair operation for this stale branch status. Treat the Supabase branch metadata status as BLOCKED pending an authoritative Supabase GitHub-integration diagnosis; do not claim it is resolved.

### Database-level authenticated-role simulation (not browser E2E)
Using separate Testing identities with PostgreSQL role `authenticated` and JWT subject claims inside rolled-back read-only transactions:
- Buyer: 0 Bridge titles visible.
- Independent Creator: 3 creator titles visible; no Studio titles visible.
- Platform Admin: 17 titles visible.
- Legal Reviewer: 17 titles visible. The current `bridge_private.is_staff()` helper includes `legal_reviewer`; the title-scoped legal reviewer assignment table currently has 0 active assignments. This exposes broad title-metadata visibility for Legal Reviewer and requires a separately reviewed, fail-closed authorization correction before role-isolation can be certified.
- Studio identity A: 11 Studio titles visible.
- Studio identity B: 2 titles visible, including records whose `owner_account_type` values are `platform_admin` and `independent_creator`. These are owner/profile classification inconsistencies to investigate; no data was changed.
- These are database RLS-context simulations, not real signed-in browser sessions. They do not certify cross-role UI/API behavior, private-document isolation, or authenticated Realtime event delivery.

### Publishing Desk
- The Preview `/cms?tab=publishing` route returns HTTP 200 and serves the application shell.
- No authenticated Super Admin browser session was available on the Preview origin during this pass. The Publishing Desk preflight action, server authorization response, and publication read-back remain NOT VERIFIED. No publish action was invoked.
- The logged-in browser session inspected during this pass belongs to a Creator on the Production domain; it was not used to test or mutate Testing/Production.

### Safety and release posture
- Only the Testing database received the additive Realtime publication migration.
- No Production schema, setting, secret, title, rights, QC/Legal decision, payment, settlement, entitlement, delivery or publication state changed.
- Production remains HOLD / NOT CERTIFIED. PR remains Draft and unmerged.


## Follow-up implementation — Legal Reviewer title-read isolation — 2026-12-16

- Added migration `20261216103000_scope_legal_reviewer_title_reads.sql` in PR #1260.
- The change removes the broad `is_staff()` shortcut for the Legal Reviewer role inside `bridge_private.can_read_title(text)`.
- A Legal Reviewer can read title metadata only when an active, non-revoked `LEGAL` assignment matches both the title and the current user. Other staff roles retain the existing staff visibility path; title owners/managers and Buyer access retain their existing checks.
- This migration does not grant browser access to private evidence/reviewer tables and does not authorize a review decision.
- Testing database inspection confirmed the assignment table currently contains zero assignments. No Testing or Production database was changed for this code-only migration.
- Migration replay, exact-head CI, and Preview redeployment are pending for the new commit. The correction is NOT VERIFIED until isolated replay and role-isolation regression checks pass.
- Studio owner/profile classification mismatches remain investigation-only; no title records were edited.
- Production remains HOLD / NOT CERTIFIED. No Production deployment or database mutation was performed.


## Studio workspace isolation and Legal Reviewer regression check — 2026-12-16

### Studio workspace implementation
- Updated the server-side Studio finished-film query to require `owner_account_type = 'studio'`, the current owner or active organization membership, and `submission_type = 'finished_film'`.
- When the environment has `record_classification`, the Studio title list excludes records explicitly classified `TEST`; the query checks schema metadata first because Production does not currently have this column.
- Applied the same schema-aware TEST exclusion to the DIT finished-film selector. Production-compatible fallback queries do not reference the absent column.
- Read-only Testing query confirmed 3 non-TEST Studio finished-film records and 6 TEST-classified finished-film records in the fixture dataset. No title rows were edited, deleted, reclassified, or transferred.
- The Preview `/studio` route returned HTTP 200. This is route-shell verification only; an authenticated Studio browser session and actual UI data rendering remain NOT VERIFIED.

### Legal Reviewer assignment isolation
- Applied migration `20261216103000_scope_legal_reviewer_title_reads.sql` to Supabase Testing project `jbymleftneggcgutlcqu` only.
- In a single rollback-only transaction, simulated the authenticated Legal Reviewer identity and inserted one temporary assignment for a single title. Result: assigned title allowed; unrelated unassigned title denied. The transaction was rolled back; no reviewer assignment remains.
- The existing Testing assignment table had 0 active assignments before the test.
- This validates the database function's positive and negative title-read cases, not the full browser/API cross-role E2E suite.

### Latest code verification
- Code head at the time of this entry: `20d75c4fd3e5e2959ce80e148e42fc1c7f3faf3b`.
- Previous exact-head CI gate on `868a0d86108a6611d30a1ac860de592bd9344ccb`: main gate PASS, including build, TypeScript, ESLint, unit tests and secret scan; Scope A PostgreSQL PASS. Isolated Supabase migration replay and workflow PostgreSQL checks were still running at last observation.
- Latest Preview deployment for `868a0d8` was READY and `/studio` returned HTTP 200. The newer `20d75c4` code commit requires its own CI and Preview verification.
- Production migration-source reconciliation, authenticated browser E2E, Realtime websocket delivery/reconnect, and Production DB credential authentication remain BLOCKED / NOT VERIFIED. Production remains HOLD / NOT CERTIFIED.

## Coordinated Preview and public-route smoke verification — 2026-12-16

### Bridge Preview
- PR #1264 public Creator-experience Preview: `/` and `/creator` returned HTTP 200 from Vercel's authenticated deployment fetch.
- PR #1260 integration Preview: `/` and `/creator` returned HTTP 200 from Vercel's authenticated deployment fetch.
- Additional PR #1264 public routes returned HTTP 200: `/for-film-owners`, `/for-studios`, `/for-buyers`, `/film-licensing`, `/media-storage`, `/contact`, `/privacy`, `/terms`, `/login`, and `/signup`.
- These checks establish HTTP route availability only. They do not establish successful client hydration, authenticated login, dashboard data access, role isolation, or database connectivity.
- Current Vercel Preview environment inventory for PR #1260 contains the Testing-only selector and Supabase API/public client settings but does **not** contain a branch-scoped `DATABASE_URL`. Do not infer a working server-side PostgreSQL connection from HTTP 200 HTML-shell responses.
- The protected Testing-only `DATABASE_URL` remains present on PR #1264's branch. Do not move or replace that secret as a shortcut; preserve the existing Preview configuration.

### Crayons Loop Production public routes
- `/browse`, `/login`, `/my-list`, `/terms`, `/privacy`, and `/refund` returned HTTP 200.
- `/api/titles/public` returned HTTP 200 with `count: 0` and an empty title list. This is consistent with the current Bridge publication-authority gate; no title was added or authorized.
- These are public HTTP smoke checks, not signed-in viewer, payment, entitlement, rental, HLS, or OCI playback E2E.
- The inspected Loop runtime-error query returned no runtime errors in the selected 24-hour window; this does not certify media delivery or payment flows.

### Current execution blockers
1. PR #1260 requires a verified, branch-scoped Testing PostgreSQL credential before authenticated Bridge server workflows can be certified. The existing credential on PR #1264 is protected and is not being exposed or reassigned.
2. Legal Reviewer and cross-tenant isolation still require a verified test identity and authenticated negative/positive E2E. The Testing database currently has no email-verified Legal Reviewer profile available for this pass.
3. Loop still requires positive and negative protected playback tests against synthetic-only Testing media, including OCI Primary/Recovery read-back and HLS manifest/segment authorization.
4. Razorpay checkout/capture/refund and Bridge ledger reconciliation require isolated Testing service credentials and controlled test transactions.

### Safety
No Production database, migration, environment variable, deployment, title, rights, QC/Legal decision, payment, entitlement, delivery, publication, or playback state was changed by these smoke checks. PRs remain unmerged; Production remains HOLD / NOT CERTIFIED.