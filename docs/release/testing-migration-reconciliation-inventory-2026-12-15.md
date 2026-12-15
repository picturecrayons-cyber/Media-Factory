# Testing migration reconciliation inventory — 2026-12-15

## Scope and safety

Read-only source/provenance inventory for Testing Supabase project `jbymleftneggcgutlcqu`, compared with repository `picturecrayons-cyber/Media-Factory` at `main` commit `e385cad3edac2a1254b1fd6609006984e15ea400`.

This is an evidence register only. No hosted database writes, DDL/DML, migration execution, reset, rebase, branch repair, migration-file restoration, secrets access, environment changes, merge, deployment, OCI operation, payment action, or Loop publication was performed or authorized by this inventory.

## Reconciliation snapshot

- Testing migration ledger: **247** versions.
- Historical PR #1065 manifest: **178** versions, all 178 still present in the current Testing ledger.
- Additional current ledger versions absent from that historical manifest: **69**.
- Historical manifest checkpoint (2026-12-05): 17 `RECOVERED_EXACT`, 5 `RECOVERED_VERSION_MISMATCH`, 156 `SOURCE_NOT_YET_RECOVERED`. These are retained as historical statuses, not silently promoted to current PASS.
- Current `supabase/migrations` directory on `main`: **107** timestamped SQL files.
- Exact 14-digit filename-prefix matches against the 247 Testing ledger versions: **1**. The other **246** are filename-version mismatches against this active directory; this does not mean 246 SQL bodies are lost, because historical source files and version aliases may exist elsewhere.
- The Supabase workflow log reports: `Remote migration versions not found in local migrations directory.`

## Newly added 69-version cohort

Five source candidates have been located:
1. `20261004102348` — `supabase/migrations/20261004102348_delivery_trace_finance.sql` on `main`; 4,003 bytes; prior manifest SQL SHA-256 `7477570a8184498be543e14efa8ac0a46b15510c3e4ee3f4195d7a79a7724a5a`.
2. `20261210150000` — historical source in PR #1158 commit `6c244627945898965df2e6fe636dbfe8268362c0`; Git blob `cac7958d8cb1896ec94fd52e4ae1413ff54ae5a0`.
3. `20261210170000` — same PR #1158 commit; Git blob `056d0ad41045b45726e372c261c45b87a12f6627`.
4. `20261210180000` — same PR #1158 commit; Git blob `facc0b905e6025e2560bb4a29200eb0eb51ac4da`.
5. `20261210190000` — same PR #1158 commit; Git blob `c2e04a523c223a660be337e2c200d5e3c0f15163`.

**Important:** all five corresponding Testing ledger rows have NULL `statements`. Therefore source-file discovery does not prove that the exact SQL body applied to Testing matches the candidate source. Applied-body equivalence remains **NOT VERIFIED** for all five.

The remaining **64** newly added versions have no source/commit/PR mapping established in this pass.

## Duplicate and lineage controls

- Preserve distinct versions even when migration names are identical.
- In particular, `20261214133122` and `20261214133215` are separate Testing records with distinct SQL statement fingerprints from prior read-only inspection; do not collapse them.
- Do not replay Production's 108-migration stream into Testing. Testing has its own 247-entry history, including Testing-only and branch-specific changes.
- A current catalog footprint is not proof of historical source identity or execution order.
- Do not infer that a source candidate is safe to reapply. No replay allowlist is created here.

## Required next evidence

1. Revalidate the historical 178 source mappings against their immutable refs and current ledger records.
2. Map the 64 newly added versions to exact repository paths, commits and originating PRs.
3. Retrieve authoritative original SQL for NULL-statement rows where possible; otherwise preserve explicit provenance uncertainty.
4. Compare candidate file bytes and SHA-256 to authoritative applied statements wherever those statements are available.
5. Review dependencies and order separately for Testing-only migrations.
6. Reconstruct a Testing-specific disposable replay set only after source provenance is proven; never use Production's 108-entry manifest as a substitute.
7. Obtain separate approval before any Testing branch repair, reset, rebase, migration execution or hosted write.

## Decision

- Immediate workflow failure category: **remote/local migration filename-history divergence — evidenced**.
- Historical cause of the divergence: **NOT VERIFIED**.
- Exact applied SQL provenance for the five NULL-statement rows: **NOT VERIFIED**.
- Testing branch status: **MIGRATIONS_FAILED**.
- Repair authorization: **NOT GRANTED**.
- Production: **READ-ONLY / HOLD / NO-GO**.

Bridge authorizes → Loop delivers. NO EVIDENCE = NO-GO.
