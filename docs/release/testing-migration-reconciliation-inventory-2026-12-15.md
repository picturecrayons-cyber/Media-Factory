# Testing migration reconciliation inventory — 2026-12-15

## Scope and safety

Read-only source/provenance inventory for Testing Supabase project `jbymleftneggcgutlcqu`, compared with repository `picturecrayons-cyber/Media-Factory`. Historical source references are pinned to the PR head commits recorded in the CSV; current-main comparisons use the main branch.

This is an evidence register only. No hosted database writes, DDL/DML, migration execution, reset, rebase, branch repair, migration-file restoration, secrets access, environment changes, merge, deployment, OCI operation, payment action, or Loop publication was performed. The inventory does not authorize repair or replay.

## Reconciliation snapshot

- Testing migration ledger: **247** versions.
- Historical PR #1065 manifest: **178** versions, all 178 still present in the current Testing ledger.
- Additional current ledger versions absent from that historical manifest: **69**.
- Historical manifest checkpoint (2026-12-05): 17 `RECOVERED_EXACT`, 5 `RECOVERED_VERSION_MISMATCH`, 156 `SOURCE_NOT_YET_RECOVERED`. These remain historical statuses, not a fresh certification.
- Current `supabase/migrations` directory on `main`: **107** timestamped SQL files.
- Exact 14-digit filename-prefix matches against the 247 Testing ledger versions: **1**. The other **246** are filename-version mismatches against that active directory; this does not mean 246 SQL bodies are lost because historical source files and aliases exist in PR branches and legacy folders.
- Supabase workflow log failure: `Remote migration versions not found in local migrations directory.`

## Reassessment of the 69 additional versions

The 69-row cohort has now been compared against historical PR file artifacts and the Testing migration ledger's stored `statements` arrays. The CSV contains the per-version candidate path, immutable PR head ref, PR number, Git blob SHA, and fingerprint assessment.

| Assessment | Count |
|---|---:|
| Source file SHA-256 exactly matches reconstructed Testing ledger statements | 16 |
| SHA-256 matches after removing one terminal LF from the candidate file | 7 |
| Related source candidate found, but MD5 does not match the ledger row | 26 |
| Source candidate found, but Testing ledger `statements` is NULL | 5 |
| No source candidate mapped in this pass | **15** |
| **Total additional versions** | **69** |

For the stronger confirmation, the Testing-side value is `encode(sha256(convert_to(array_to_string(statements, E'\\n'),'UTF8')),'hex')`; the source-side value is SHA-256 of the historical file bytes, checked both as-is and with exactly one final line-feed removed. Exact SHA-256 and byte-count matches establish that the reconstructed ledger SQL bytes match the candidate file. A one-LF-normalized match is recorded separately and is not described as byte-for-byte identity. MD5 was used only as an initial candidate filter; the 23 confirmed matches have SHA-256 evidence recorded in the CSV.

### Important confirmed lineage

- Five evidence-workflow SQL files in PR #1143 match Testing ledger rows exactly; the corresponding later PR #1229 timestamp-wrapped files also match their separate ledger entries.
- The title-evidence owner-correction, buyer-deal-room, distribution-interest and storage-catalog correction files have multiple matching ledger records/aliases; each version remains a distinct ledger row.
- The buyer-deal-room file matches version `20261210042603` exactly and matches version `20261209160755` after removal of one terminal LF; both comparisons have SHA-256 fingerprints. The title-submission-drafts source in PR #1166 matches Testing version `20261210223944` after removal of one terminal LF.
- Several source candidates exist in PRs #1104, #1105, #1110, #1117, #1119, #1127, #1147, #1170, #1179, #1180, #1213, #1225 and #1234, but their content fingerprints do not match the corresponding ledger rows. They must not be silently treated as the applied SQL.
- The five NULL-statement rows are `20261004102348` and `20261210150000`, `20261210170000`, `20261210180000`, `20261210190000`. Candidate sources have been located, but the exact applied SQL cannot be verified from the Testing ledger.
- The two business-enquiry versions `20261214133122` and `20261214133215` remain separate; the single PR #1234 candidate file does not match either ledger fingerprint and cannot account for both.

## Outstanding source mapping

The following **15** additional versions still have no source candidate mapped in this pass: `20261206014651`, `20261206021937`, `20261206085544`, `20261206085550`, `20261206090327`, `20261207091914`, `20261209092704`, `20261211072025`, `20261211095416`, `20261211095442`, `20261213124336`, `20261214081633`, `20261214081901`, `20261214081936`, `20261214141738`.

## Duplicate and lineage controls

- Preserve distinct versions even when migration names are identical.
- Do not replay Production's 108-migration stream into Testing. Testing has its own 247-entry history, including Testing-only and branch-specific changes.
- A current catalog footprint is not proof of historical source identity or execution order.
- A related file with a mismatching fingerprint is not accepted as the applied SQL.
- Do not infer that a source candidate is safe to reapply. No replay allowlist is created here.

## Required next evidence

1. Recover authoritative original SQL for the five NULL-statement rows from a trusted backup or original migration runner artifact.
2. Resolve the 26 related-source fingerprint mismatches against the actual migration runner artifacts, original commits, or immutable backups; do not overwrite the mismatch with a later PR version.
3. Locate source for the 15 unmapped versions.
4. Revalidate the historical 178 source mappings against their immutable refs and current ledger records.
5. Reconstruct a Testing-specific disposable replay set only after source provenance and order are proven; never use Production's 108-entry manifest as a substitute.
6. Obtain separate approval before any Testing branch repair, reset, rebase, migration execution or hosted write.

## Additional read-only fingerprint pass — 2026-12-15

A follow-up SELECT-only query retrieved the reconstructed SQL statement bodies for all 15 versions previously classified as unmapped. Their ledger-side SHA-256 values and exact byte counts are now recorded in the CSV. This improves the evidence baseline but does **not** recover repository source files or prove source provenance.

- 15/15 ledger bodies are now fingerprinted (byte count + SHA-256).
- 0/15 authoritative source-file/commit/PR matches were established by the additional exact-name searches and commit searches in this pass.
- Historical PRs were inspected for related topics (including PRs #499, #681, #741, #913, #971, #1051 and others); related artifacts with different filenames or migration bodies remain candidates only and are not treated as the applied SQL.
- In particular, similar StreamVista, Story/Concept, Loop account-view and viewer-profile changes found in historical PRs are not accepted as equivalent without exact SHA-256/body comparison.
- The 15 rows remain `LEDGER_BODY_HASH_CAPTURED_SOURCE_UNMAPPED`; no synthetic replacement SQL has been created.

This query was read-only against Testing project `jbymleftneggcgutlcqu`. No schema, data, migration history, branch status or configuration was changed.

### Replay-sensitive DML finding

The reconstructed ledger body for version `20261206021937` (`20261206030000_bridge_story_concept_checkout_schema`, 8,519 bytes; SHA-256 `0dac59e7f9d4a16772d2dd510ba89435b13f15bb08c8176d60cc99774fbfc637`) is not schema-only. It also inserts/updates the Story / Concept service catalog and service-rate records, including an active rate of **₹1,499 before GST**.

This is a material historical pricing/configuration side effect. The current approved isolated implementation policy is ₹99 inclusive of GST, so this historical migration body must be treated as a policy conflict and must not be replayed into any shared or hosted environment. Any disposable replay plan must explicitly isolate or safely account for this DML and must not seed a customer-facing active rate. Do not rewrite the historical source body to make the hash pass; retain the original evidence and handle policy alignment through a separately reviewed change.

## Decision

- Immediate workflow failure category: **remote/local migration filename-history divergence — evidenced**.
- Historical cause of the divergence: **NOT VERIFIED**.
- Testing source provenance: **PARTIALLY RECONCILED; NOT CERTIFIED**.
- Testing branch status: **MIGRATIONS_FAILED**.
- Repair authorization: **NOT GRANTED**.
- Production: **READ-ONLY / HOLD / NO-GO**.

Bridge authorizes → Loop delivers. NO EVIDENCE = NO-GO.
