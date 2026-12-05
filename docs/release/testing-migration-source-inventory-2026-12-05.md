# Testing migration source inventory — 2026-12-05

**Status:** Read-only inventory and source-provenance report. No migration is applied by this document.
**Canonical repository:** `picturecrayons-cyber/Media-Factory`
**Testing project:** `jbymleftneggcgutlcqu`
**Production project:** `mlmgugivsyoxzdgwkbpu`

## 1. Live migration-ledger snapshot

A fresh read-only ledger comparison on 2026-12-05 returned:

| Environment | Ledger records |
|---|---:|
| Testing | 178 |
| Production | 89 |
| Shared version IDs | 0 |
| Testing-only version IDs | 178 |
| Production-only version IDs | 89 |

The earlier working snapshot reported 172 Testing records. The current live ledger and CSV manifest contain 178 Testing records. Reconcile every entry by version; do not assume additional records are harmless. Zero shared version IDs means these ledgers are not a common migration lineage. Do not run a blanket `db push`, migration repair, reset, or replay of all 174 Testing records into Production.

## 2. Feature-wise ledger classification

The following is an exclusive first-pass classification by migration name. Cross-cutting and ambiguous entries remain in the unclassified bucket until source SQL and dependencies are verified.

| Feature group | Count | Representative ledger entries |
|---|---:|---|
| Rights, Legal, Ownership | 38 | `bridge_rights_evidence_verification`, `bridge_legal_evidence_vault`, `bridge_verified_title_claim_review`, `bridge_creator_ownership_legal_submissions_testing` |
| Finance, Commercial, Vendor | 14 | `test_only_bridge_commercial_engine`, `revenue_distribution_intelligence`, `bridge_super_admin_vendor_cost_control`, `bridge_distribution_revenue_schedule`, `bridge_title_finance_and_reconciliation_testing` |
| Distribution, Publication, Buyer | 22 | `loop_public_catalog_rpc`, `bridge_creator_distribution_mandates`, `bridge_loop_publication_status_normalization`, `bridge_distribution_interest_requests` |
| DIT, Ingest, Storage | 14 | `bridge_dit_ingest_testing`, `bridge_asset_sha256`, `bridge_dit_physical_hdd`, `bridge_dit_physical_hdd_verification` |
| Studio, Production, Membership | 14 | `bridge_production_schedule`, `bridge_membership_control_plane`, `bridge_production_projects_dit_lifecycle`, `bridge_production_operations_schema_parity` |
| Loop, Viewer, Playback | 24 | `loop_runtime_tables_and_atomic_tvod_fulfillment_staging`, `loop_viewer_profiles`, `loop_two_month_pass_entitlements`, `loop_viewer_profile_isolation` |
| Auth, Security, RLS, Platform | 13 | `testing_security_hardening`, `bridge_staging_identity_links_reconciliation`, `testing_deny_unclassified_rls_tables_and_lock_trigger_search_path`, `harden_dit_trigger_search_path` |
| Cross-cutting / needs classification | 35 | Core baseline, archive/lifecycle, CMS, service requests, notification outbox, audit ledger, title relationship register, and other shared workflow changes |

This table is a classification aid, not an approval list. Each migration still needs exact source provenance, checksums, dependency ordering, schema compatibility, and security review.

## 3. Source-recovery status and confirmed source locations

The companion CSV `docs/release/testing-174-migration-source-manifest-2026-12-05.csv` contains all 178 ledger rows. At this checkpoint, 13 source files have exact ledger-version matches, 9 additional source candidates have been located on known PR branches but their filenames/version prefixes differ from the ledger, and 156 source files remain unverified or unrecovered. The 9 version-mismatched candidates are not yet proven equivalent to their ledger entries. Git blob IDs are recorded for the 22 located files; these are Git object identifiers, not SHA-256 content checksums. Do not treat a version-mismatched file as the canonical source until its original migration provenance and SQL equivalence are established.



These files were located and read from their exact PR branch or commit. They are not automatically part of the active Production migration stream.

### Rights, Legal, Ownership
- PR #1034, branch `fix/bridge-title-evidence-license-ci-20261203`:
  - `supabase/testing-migrations/20261129205417_bridge_legal_evidence_vault.sql`
  - `supabase/testing-migrations/20261130111741_bridge_rights_evidence_vault_binding.sql`
  - Additional Production-candidate chain:
    `supabase/production-candidate-migrations/20261203090000_bridge_rights_evidence_baseline.sql` through `20261203090500_bridge_legal_document_service_role_write_lockdown.sql`.
  - The candidate chain is explicitly gated and is not an authorization to apply it.
- PR #1056, branch `fix/malayalakkara-ownership-legal-integration-r3-20261204`:
  - `supabase/migrations/20261204190000_bridge_creator_ownership_legal_submissions.sql`
  - Adds private owner legal drafts, immutable submitted packages, package/intake events, and append-only triggers.
- PR #1057, branch `feat/bridge-title-ownership-commercial-mapping-20261204`:
  - `supabase/migrations/20261204210000_bridge_title_ownership_commercial_mapping.sql`
  - Adds title relationship, scope, investment agreement and event structures; changes account, organization and membership-role constraints. This needs a dedicated compatibility review because Production and Testing membership keys and organization constraints differ.

### Finance, Commercial, Vendor
- PR #1006 / PR #1031:
  - `supabase/migrations/20261203090000_bridge_distribution_revenue_schedule.sql`
  - Defines channel schedules, statements, statement rows and settlements; browser table access is revoked and service-role access is explicitly granted.
- PR #995, branch `feat/bridge-super-admin-vendor-cost-control-20261203`:
  - `supabase/migrations/20261203010000_bridge_super_admin_vendor_cost_control.sql`
  - Defines vendor services, budgets, expenses, expense events and usage snapshots, with immutable-event and amount-lock triggers.

### DIT, Studio, Production
- PR #886, branch `feat/studio-production-management-rbac-20261127`:
  - `supabase/migrations/20261126221143_bridge_production_projects_dit_lifecycle.sql`
  - `supabase/migrations/20261127130000_bridge_production_project_operations.sql`
- PR #887, branch `feat/production-workspace-testing-only-20261127`:
  - `supabase/migrations/20261127130000_bridge_production_workspace_foundation.sql`
- PR #926, branch `feat/bridge-dit-oci-multipart-20261129`:
  - `supabase/migrations/20261129000012_bridge_dit_physical_hdd_20261129.sql`
  - `supabase/migrations/20261129000435_bridge_dit_hdd_evidence_retention_20261129.sql`
- PR #709, branch `codex/bridge-studio-operations-phase2-20261118`:
  - `supabase/migrations/20261118100000_bridge_production_schedule_20261118.sql`
  - `supabase/migrations/20261118110000_bridge_studio_invites_and_owner_transfer_20261118.sql`

### Loop
- PR #681, exact head commit `24a5681b6c53f859497c9ac414f84c0154c20e37`:
  - `supabase/staging-recovery/20261116224138_loop_viewer_profiles_20261117.sql`
  - `supabase/staging-recovery/20261116224140_loop_watchlists_20261117.sql`
- These are recovery sources, not proof that all Loop runtime, entitlement, catalog and playback migrations have been recovered. The remaining Loop migration chain still needs a complete source-to-ledger mapping.

### Distribution
- PR #1058, branch `feat/creator-desk-guided-workflow-r1-20261204`:
  - `supabase/migrations/20261204162229_bridge_distribution_interest_requests_20261204.sql`
  - Related production-operations schema parity and explicit-deny policy files are also in this branch.

## 4. Dependencies and incompatibilities requiring explicit reconciliation

The following are known hard blockers from the live schema comparison and recovered source review:

1. **Loop identifiers:** Production uses UUID for `loop_titles.id`, `bridge_loop_publications.id`, and several Loop title references; Testing uses TEXT for these objects. Production `loop_media_migration_queue.id` is BIGINT while Testing is UUID. Testing fixture publication IDs are non-UUID and must never be copied.
2. **Loop publication:** Production has one publication row and Testing has two fixture rows with NULL `loop_title_id`. The Testing fixture records cannot be promoted as data. Publication-state normalization requires a preflight of every existing Production state and a controlled, separately approved data conversion.
3. **Studio memberships:** Production `bridge_organization_memberships` uses composite primary key `(organization_id,user_id)`; Testing uses a separate `id`. Migration #1057's membership-role constraint changes must be tested against both schemas without rewriting Production memberships.
4. **Foreign keys and uniqueness:** Rights evidence requires a composite unique key on `bridge_rights_grants(id,title_id)`, exact title/grant/asset relationships and non-cascading evidence retention. Verify referenced columns and types before applying any candidate.
5. **Finance and vendor:** Monetary amounts use integer minor units / BIGINT and currency fields. Confirm constraints, indexes, service-only grants, event immutability and idempotency before promotion.
6. **DIT:** HDD evidence and ingest lifecycle changes depend on the existing DIT ingest/session and asset schema. Confirm exact FK target types, retention behavior and OCI object-key handling.
7. **RLS and SECURITY DEFINER:** Recompute effective grants and permissive-policy OR behavior. Review fixed `search_path`, row-security behavior, function EXECUTE privileges, trigger execution and role claims for every helper.

## 5. Disposable replay status

PR #1061 exact-head GitHub CI completed successfully. The workflow jobs reported:
- `gate`: success (build, Vercel output check, typecheck, ESLint, unit tests, secret scan).
- `workflow-postgres`: success.
- `supabase-migration-replay`: success.

The exact workflow log states that **70 Production-ledger migrations** replayed in a fresh local Supabase stack. The same job also restored several verified pre-ledger schema helpers locally. This is not evidence that all 89 Production migration-ledger records were replayed, and it does not replay the 174-entry Testing ledger or all feature candidates. Do not describe it as full Testing replay certification.

Feature-by-feature replay remains incomplete. The latest live manifest has 178 Testing ledger entries: 13 exact-version sources recovered, 9 version-mismatched candidates located but not provenance-verified, and 156 missing/unverified. Nine exact-version files are in the active `supabase/testing-recovered-migrations/` replay allowlist; the other four recovered files remain excluded pending their prerequisite chain. The local-only runner executes after the 70-migration Production baseline, checks that the connection is loopback-only, wraps each candidate in its own transaction and records individual results.

The latest completed feature-replay attempt (CI run #7793, commit `8182840d0b07560965014217195a290aedcf57da`) passed 8 of 9 candidates. The only failure was `20261130111741_bridge_rights_evidence_vault_binding.sql`, because the disposable Production baseline does not include the Testing-only prerequisite table `public.bridge_rights_evidence`. The other eight candidates passed. A related historical SQL source from PR #506 is now preserved at `supabase/testing-source-recovery/0021_bridge_rights_evidence_verification_pr506_candidate.sql` (branch `fix/bridge-licensing-p0-idempotency-20261107`, commit `54557af1d576380db05116f5726954bbb21a9556`, blob `1d3d70184ba62874b5c500f9b1fb75e434cf32cd`). It is not the exact timestamped Testing migration `20261110193739_bridge_rights_evidence_verification_0021_staging.sql`; its source provenance and SQL equivalence are not proven and it remains excluded from replay. A reconstructed baseline from PR #1034 was considered but rejected because it would substitute reconstructed SQL for the missing exact prerequisite. No fixture or substitute migration is retained. Recover and provenance-verify the exact prerequisite and its dependencies before replay can pass.

The candidate security SQL in PR #1061 remains outside `supabase/migrations/`, unmerged and unapplied. Vercel Bridge and Media-Factory checks are successful for that commit. Authenticated role-isolation E2E and protected playback are not verified by these CI checks.

## 6. Next safe execution sequence

1. Build a per-version source manifest for all 178 Testing ledger entries: exact SQL path, originating PR/commit, SHA-256, feature, dependencies and status (recovered / missing / superseded / test-only).
2. Recover the missing source files from their originating PRs and commits. Where source cannot be proven, mark the migration unrecoverable; do not reconstruct from a table name alone.
3. For each feature, prepare a new additive Production-compatible candidate migration, preserving Production UUID/BIGINT contracts and Production data. Do not copy Testing rows.
4. Add schema-diff and data-precondition checks before any conversion. Treat status/default/constraint changes as separate, explicitly reviewed migrations.
5. Replay the candidate feature chain on a disposable local database built from the current Production baseline, then run a separate disposable Testing-baseline replay for Testing-only reconciliation. Keep the two replay tracks separate.
6. Run catalog checks for RLS, grants, triggers, SECURITY DEFINER and function EXECUTE. Run authenticated Creator, Studio, Legal Reviewer, Admin and Super Admin isolation tests.
7. Verify Bridge-authorized Loop publication, entitlement and protected OCI playback/revocation. No publication or rights state is changed as part of these tests.
8. Independent review and release approval are required before any hosted database migration or Production promotion.

## 7. Non-effects

This inventory did not apply SQL to either hosted database, copy Testing data, modify film/user/rights/QC/payment/entitlement records, merge PRs, or change publication eligibility. Production remains **HOLD / NOT CERTIFIED**.


## 8. Current isolated feature replay candidate set

Nine exact-version Testing source files are staged for local disposable replay. Four additional exact-version files have been recovered into `supabase/testing-source-recovery/` for dependency review; they are deliberately not yet in the replay allowlist:

- Loop viewer profiles and watchlists (2)
- Studio production project / DIT lifecycle (1)
- DIT HDD verification and evidence retention (2)
- Legal evidence vault and rights evidence binding (2)
- Distribution interest requests (1)
- Production operations schema parity (1)

The four additional recovered sources are PR #974 (`fix/testing-ownership-claim-approval-20261130`): legal-case internal read policy, verified title-claim review, verified-owner privilege hardening, and claim-decision privileged-path hardening. Their exact Testing ledger versions and Git blob IDs are recorded in the CSV. Their dependency chain, especially the independent-title-claims base migration, must be recovered and verified before replay. The runner is local-only and refuses any non-loopback host, non-standard port, or non-`/postgres` database path. It executes each file separately so one failed candidate does not prevent independent candidates from being tested. This replay uses the clean local Supabase stack in GitHub Actions; it does not create a hosted Supabase branch or incur Supabase branch compute charges.

A successful result for these nine files would validate only these exact sources against the recovered local baseline. It would not certify the remaining 169 ledger entries, and it would not prove Production promotion safety.
