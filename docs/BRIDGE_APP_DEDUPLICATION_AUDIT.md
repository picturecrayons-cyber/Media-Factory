# Crayons Bridge App Deduplication Audit

Audit scope: canonical `main` snapshot `491c2e473f74c52be867e57d5ecc06df0298be21`, with Phase 1 cleanup on `chore/bridge-app-deduplication-20261218`.

## Confirmed duplicate navigation

- `/dashboard` rendered a Super Admin card directory, while its first card linked to `/admin`, which already renders the Super Admin operational overview and command center.
- `/app` redirected to `/dashboard`, creating an unnecessary redirect hop for a legacy entry point.
- The Super Admin shell's Home link targeted `/dashboard`, not the actual canonical control plane.

### Phase 1 resolution

- `/admin` is the single canonical Super Admin home.
- `/dashboard` remains as a compatibility route and redirects directly to `/admin`.
- `/app` remains as a compatibility route and redirects directly to `/admin`.
- Super Admin shell Home now links directly to `/admin`.

No Production data, roles, permissions, title records, rights, QC, legal, payments, publication records, or environment variables are changed.

## Additional confirmed duplication and safety issues

- The Super Admin and CMS routes each maintained their own hard-coded copy of the same three Production title IDs. The Super Admin preflight had a one-character typo in the third ID, so its preflight list could silently omit that Production title. Both routes now use one shared, read-only Production title scope.
- The Super Admin Release Preflight displayed “Read-only · No publication changes” but also contained an `Authorize Loop` action that called the publication mutation. That action has been removed; this panel now only runs the preflight query and displays blockers/results.
- Creator and Studio dashboards repeated the same card rendering markup. Their role-specific cards and state remain separate, while the shared visual/link/disabled-card rendering now lives in `BridgeDashboardCard`.

## Similar surfaces reviewed; not safe to delete as duplicates

- `/internal` includes internal-role operations, invitation controls, audit history, and a distribution desk.
- `/cms` is the Super Admin control plane for ingest, licensing and Loop publication.
- These surfaces overlap in distribution information, but have different authorization and operational scope. Consolidation requires a permission-by-permission review before removing any action.
- `/workspace` is the canonical title library; `/title/:id` is a title-scoped record. They are related, not duplicates.
- `/creator` and `/studio` share dashboard patterns but have distinct role-scoped capabilities. Keep separate authorization and data scope; extract shared presentation only where behavior is identical.
- `/loop-cms` redirects to `/cms`; retain this legacy compatibility route to avoid breaking existing bookmarks and inbound links.
- Public landing pages reuse `SeoLandingPage`; this is shared component reuse, not duplicate implementations.

## Remaining app-wide audit

1. Compare all route destinations and primary navigation entries for duplicate destinations and dead ends.
2. Compare repeated page sections and forms; extract shared components only when behavior and authorization match.
3. Compare server functions and data access paths for duplicate business logic; preserve one canonical server-side authorization boundary.
4. Review migrations and database objects for genuinely redundant schema only after checking dependencies, RLS, triggers, RPCs, and production data.
5. Run route, type, lint, unit, migration replay, and authenticated role-isolation tests on the exact PR commit.

## Phase 2 findings and implementation

### Route and page inventory

- `/admin` is the canonical Super Admin home; `/dashboard` and `/app` are compatibility redirects.
- `/cms` is the operational ingest, licensing and Loop publication control plane.
- `/admin-cms` is a separate, role-protected editor for public homepage copy. It is not a duplicate of operational CMS.
- `/loop-cms` is a legacy redirect to `/cms`.
- `/media-storage` is a public enquiry/marketing page, not an authenticated storage workspace.
- `/workspace` is the title library; `/title/:id` is the title-scoped workspace.
- `/onboarding`, `/submit-film`, and `/submit-concept` have different account, rights-evidence, and concept-curation requirements. Their forms must not be collapsed into one generic submission path.
- `CreateTitleForm` and `StoryConceptForm` are already shared components used by their applicable submission surfaces.

### Server-function and form review

- The standard title-create handler, rights-ready intake handler, and story/concept intake handler all create a title record, but their validation, evidence, legal-case, and workflow contracts differ. They are not interchangeable; authorization and evidence boundaries remain separate.
- A genuine duplicate was found in title-slug generation across `titles.ts`, `submissions.ts`, and `story-concept-api.ts`. These now call one shared `buildBridgeTitleSlug` helper, with a caller-specific fallback preserved for concept-only names.
- Added unit coverage for normalization, fallback behavior, truncation, and stable ID suffixes. The new test is included in the existing `npm test` command.
- No duplicate server-side authorization boundary or database mutation path was merged as part of this phase.

### Legacy storage dependency review

- Active Bridge upload, verification, sealing and DIT paths import the OCI adapter `oci-object-storage.server.ts`.
- The AWS/S3 adapter is not referenced by the active application call paths found in this review; it remains isolated to its legacy compatibility test and documentation.
- The AWS packages have not been removed in this phase because the adapter is explicitly retained for legacy compatibility and the lockfile must be regenerated and validated as a separate dependency cleanup. Do not treat the presence of this legacy adapter as proof that Production media is using AWS.

### Current validation state

- Exact-head GitHub Actions CI is queued/in progress; Vercel Preview checks were pending at the time of this update.
- No build, typecheck, lint, unit-test, migration replay, or role-isolation pass is claimed until the corresponding exact-head job completes successfully.

## Production database inventory (read-only)

- Supabase Production inventory returned 167 tables across system and application schemas: 114 in `public`, 10 in `legacy_import`, plus Supabase-managed `auth`, `storage`, `realtime`, `vault`, `private`, and migration schemas.
- No duplicate table names were returned across the inspected schemas.
- Production has 111 recorded migrations; no duplicate migration names were found.
- Read-only catalog checks found zero exact duplicate index definitions and zero duplicate routine signatures.
- The `legacy_import` schema is separate and contains preserved legacy tables. It is not safe to delete merely because its data model resembles current Bridge tables.
- Supabase advisors also reported 40 RLS-enabled tables with no policies (INFO), 49 foreign keys without covering indexes, 65 unused indexes, one legacy table without a primary key, and a warning that leaked-password protection is disabled. These are separate security/performance review items, not proof of duplicate objects. No changes were made to them.

## Safety rule

Do not delete compatibility routes, database objects, permissions, or workflows solely because their names or screens look similar. No Production cleanup or data mutation is included in this PR.
