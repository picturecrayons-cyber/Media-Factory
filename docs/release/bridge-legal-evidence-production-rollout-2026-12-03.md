# Crayons Bridge legal-evidence Production rollout and rollback plan

**Status:** Candidate only — not approved for Production application  
**Implementation PR:** #973  
**Candidate source branch:** `testing/malayalakkara-verified-rights-evidence`  
**Production project:** `mlmgugivsyoxzdgwkbpu`  
**Testing project:** `jbymleftneggcgutlcqu`

## 1. Verified schema and migration position

Read-only catalog and migration-ledger inspection on 2026-12-03 established:

- Testing's migration ledger contains the legal-evidence vault, grant-binding, publication-status normalization, rights-evidence privilege-hardening, and document service-role lockdown versions:
  - `20261129205417`
  - `20261130111741`
  - `20261130112408`
  - `20261130112704`
  - `20261130113003`
- Production does not contain those migration versions.
- Production has no `public.bridge_rights_evidence` table, while Testing does.
- Production has no `bridge_rights_grants_id_title_uidx` composite unique index required by the evidence table's `(rights_grant_id,title_id)` foreign key.
- Production's `bridge_loop_publications` constraint accepts lowercase states; one existing row is `revoked`.
- Production's current grants/legal records remain unchanged. The Malayalakkara Residency record remains `RIGHTS_REVIEW`, QC `PASSED`, Legal `ACTION_REQUIRED`; no matching Loop title row was found.

The PR's previous statement that the follow-up migrations were absent from the shared Testing ledger was stale. The ledger confirms those Testing migrations are already present. No migration was applied during this audit.

## 2. Candidate migration order

The six files under `supabase/production-candidate-migrations/` are deliberately outside the normal `supabase/migrations/` Production stream until independent review and release approval:

1. `20261203090000_bridge_rights_evidence_baseline.sql`
   - Adds the missing rights-evidence table using the verified Testing schema.
   - Adds the composite `bridge_rights_grants(id,title_id)` unique index required by the foreign key.
   - Adds the asset-version, grant, title and related-agreement constraints, indexes, forced RLS and deny-browser policy.
2. `20261203090100_bridge_legal_evidence_vault.sql`
   - Adds private legal-evidence document/event/review records and the vault's server-side controls.
3. `20261203090200_bridge_rights_evidence_vault_binding.sql`
   - Binds documents to exact rights grants and adds verification, independent-review and immutable evidence controls.
4. `20261203090300_bridge_loop_publication_status_normalization.sql`
   - Converts existing lowercase states before installing the uppercase constraint: `pending → HOLD`, `authorized → AUTHORIZED`, `suspended → SUSPENDED`, `revoked → REVOKED`, `expired → EXPIRED`.
   - Aborts if any unrecognized state exists.
5. `20261203090400_bridge_rights_evidence_privilege_hardening.sql`
   - Enforces RLS and restricts rights-evidence service-role privileges.
6. `20261203090500_bridge_legal_document_service_role_write_lockdown.sql`
   - Keeps service-role access read-only for reviewer/evidence records except the specifically permitted document insert path.

The candidate chain is replayed only against the isolated local Supabase database after the recovered Production baseline. It cannot connect to hosted Testing or Production.

## 3. Pre-deployment gates

Do not copy these candidate files into `supabase/migrations/` or apply them until all items pass:

- Exact-head GitHub CI, including workflow PostgreSQL tests and the Production-candidate migration replay.
- Successful independent review of the SQL, server actions, authorization and Loop publication contract.
- Confirm the current Production schema still matches the preflight assumptions; re-run all catalog and data checks immediately before scheduling.
- Verify there are no publication authorization states outside the five supported mappings.
- Take a verified database restore point and export a schema-only snapshot; record row counts for grants, publications, legal cases and evidence tables.
- Test restoration of the backup into a separate isolated project.
- Confirm the release commit contains no Production secret or Testing fallback and that the deployment uses the intended Production environment only after approval.
- Re-run title identity, rights, QC, asset and publication checks. This migration does not approve any title or create a publication grant.

## 4. Production execution sequence — future approval required

1. Freeze the release candidate SHA and confirm exact-head CI/review.
2. Create and verify the restore point and schema snapshot.
3. Promote the six reviewed candidate SQL files into the canonical Production migration stream with a reconciled version manifest and hashes.
4. Apply migrations in the listed order in a controlled window, one transaction per file; stop immediately on the first failure.
5. Verify the new tables, foreign keys, indexes, triggers, forced RLS, browser denials and final service-role privileges.
6. Verify the publication-state conversion and confirm no unsupported states remain.
7. Deploy the compatible application release only after migration verification.
8. Run authenticated role-isolation and Bridge-to-Loop publication/revocation tests.
9. Keep Production on HOLD unless the independent reviewers and release owner certify every gate.

## 5. Rollback and recovery

**Preferred rollback is application rollback with the additive schema retained.** The new evidence and audit records are legally significant and must not be discarded.

- If a migration fails before commit, its transaction must roll back. Stop the release, preserve logs, and correct the candidate; do not continue to later files.
- If all migrations commit but application verification fails, restore the previous compatible application deployment while retaining the new tables, columns, constraints, RLS and triggers. Keep the new database safeguards enabled.
- Do not drop evidence tables, remove immutable-history triggers, weaken RLS, or revert grant/publication guards to make the old application appear healthy.
- If evidence or reviewer events have been written, use a forward-fix migration. Do not restore over those records or delete them.
- A full database restore is only an emergency recovery for a verified failed migration/release before new business evidence or approval events have been recorded, and requires the release owner and independent reviewer to authorize the restore point.
- After recovery, repeat migration-ledger reconciliation, schema checks, CI, authenticated isolation and Loop publication/revocation tests before another release attempt.

## 6. PR #925 dependency reconciliation

PR #925 is not currently a clean stack on #973:

- #925 targets `testing/bridge-rights-evidence-idempotency-20261129`, not the #973 branch.
- The two branches diverge from common base `0faf221d7b09256ceddc3b4f0d3a04312da5cdc3`.
- Comparing #973's branch to #925's head reports 164 commits ahead and 149 behind, with overlapping edits to rights workflow, publication, RBAC and title components.

Do not retarget or merge #925 blindly. After #973 backend and migration candidate verification, rebase/cherry-pick the UI-only changes onto the reviewed #973 head, resolve overlapping files against the backend contract, then run the same exact-head CI and role-isolation suite. Keep #925 draft until this reconciliation and independent review are complete.

## 7. Explicit non-effects

This candidate plan has not changed Production or shared Testing data. It does not approve title ownership, legal evidence, QC, rights grants, payment, Loop publication or entitlements. No Production migration, merge or Production deployment is authorized by this document.
