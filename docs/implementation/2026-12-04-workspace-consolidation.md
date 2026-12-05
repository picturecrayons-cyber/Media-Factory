# Creator / Studio workspace consolidation — 4 December 2026

## Canonical implementation sequence

1. Keep PR #1010's actor-scoped query/cache keys, bounded loading retries, timeout handling and DIT Primary/Recovery verification.
2. Apply PR #1033's canonical `submission_type` and nullable `record_classification` mapping.
3. Restrict the Studio finished-film gallery and DIT selector to `finished_film`.
4. Hide only rows explicitly classified as `TEST`; do not infer TEST status from names or silently reclassify existing rows.
5. Keep Story / Concept rows in the separate concept workspace, with the same owner or verified same-organization Studio scope and explicit TEST exclusion.
6. Verify the shared title query cache and poster asset cache remain scoped to actor + organization.

## Database change

The additive migration `20261204150000_bridge_title_record_classification.sql` adds a nullable classification field with an allow-list. Existing rows remain NULL. No Production data is backfilled or changed by this PR.

## Required verification

- Exact-head CI: build, TypeScript, ESLint, unit tests, secret scan and legacy-dump guard.
- Disposable local Supabase replay: all historical migrations plus the additive classification migration.
- Direct server-function authorization tests: unrelated Creator denied; Studio member allowed only within the verified organization; other-organization Studio denied; Buyer/Investor denied for owner workspaces.
- Preview browser checks: independent Creator and Studio accounts, cross-account title access denial, concept/finished-film separation, TEST filtering, and DIT session visibility.
- Slow-service retry checks and responsive desktop/mobile layout review.

## Release boundary

Draft PR only. No Production migration, classification update, title mutation, merge or deployment. QC, Legal, rights, payment, entitlement and Bridge-to-Loop publication controls remain unchanged.
