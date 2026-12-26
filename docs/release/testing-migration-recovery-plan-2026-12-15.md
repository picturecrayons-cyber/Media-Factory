# Testing Supabase Migration Recovery Plan — 2026-12-15

## Status and authorization boundary

**Status: PLAN ONLY — no repair authorized or executed.**

This plan addresses the Testing Supabase project `jbymleftneggcgutlcqu` and the connected GitHub repository `picturecrayons-cyber/Media-Factory`. It is based on the read-only inventory in PR #1238 and the observed Supabase workflow failure:

`Remote migration versions not found in local migrations directory.`

The user authorized preparation of this recovery plan and implementation preparation only. This does **not** authorize:
- Any Testing or Production database write, DDL, DML, migration execution, migration-history repair, reset, rebase, branch deletion/recreation, or data deletion.
- Any change to Supabase project settings, branch configuration, GitHub integration, environment variables, secrets, roles, grants, policies, or API exposure.
- Any merge, deployment, publication, OCI operation, payment operation, outbound mail, or Loop playback change.
- Any change to Production. Production remains READ-ONLY / HOLD / NO-GO.

A separate, explicit approval is required for each future operational phase after its exact target, commands/actions, data impact, risks, backup/recovery, rollback and verification evidence are presented.

## 1. Current evidence baseline

| Item | Current evidence | Status |
|---|---|---|
| Testing project | `jbymleftneggcgutlcqu`, ACTIVE_HEALTHY, PostgreSQL 17.11 | PASS for project health only |
| Testing remote migration ledger | 247 entries | PASS for observed count |
| Current `main` migration directory | 107 timestamped SQL files | PASS for observed count |
| Exact version-prefix matches | 1 of 247 remote versions | FAIL |
| Remote versions without exact local filename prefix | 246 | FAIL |
| Supabase workflow | Fails with “Remote migration versions not found in local migrations directory.” | FAIL |
| Original event that caused drift | Not established | NOT VERIFIED |
| Full 247-entry source/content equivalence | Not established | NOT VERIFIED |
| Testing branch recovery | Not performed | BLOCKED / NOT AUTHORIZED |
| Production state | No Production changes in this work | READ-ONLY / HOLD |

The filename-prefix comparison is not a content-equivalence test. A source may exist under another timestamp, historical branch, PR, or repository path. Do not label all 246 entries unrecoverable.

### 1.1 PR #1238 inventory classifications for the 69 versions beyond the prior 178-entry manifest

| Classification | Count | Recovery treatment |
|---|---:|---|
| Exact SHA-256 and byte-count matches | 16 | Source candidate verified against reconstructed ledger SQL |
| SHA-256 match after removing exactly one terminal LF | 7 | Normalized match; preserve original byte-level distinction in evidence |
| Related candidates with non-matching MD5 | 26 | Candidate only; not accepted as applied SQL |
| Source candidates but ledger `statements` is NULL | 5 | Cannot compare against applied SQL; require independent authoritative provenance |
| No source candidate mapped in this pass | 15 | Unresolved; search authoritative backups/history |
| **Total additional versions** | **69** | |

The earlier 178 manifest entries remain represented in the register but were not all independently revalidated in this pass. The 247-entry register is therefore an inventory, not a certification that all 247 SQL bodies are recovered.

### 1.2 Known preservation requirements

- Keep Testing migration history separate from Production's 108-entry history. **Never replay Production's 108 migrations into Testing as a shortcut.**
- Preserve the two distinct Testing versions `20261214133122` and `20261214133215`, despite their identical `name` values. Their SQL differs.
- Do not collapse timestamp aliases or duplicate names without byte-level and provenance evidence.
- Five NULL-statement ledger rows have source candidates, but the four December sources from PR #1158 are not proven to be the exact SQL applied in Testing.
- Current schema shape checks for eight target objects passed, but this does not prove migration source equivalence, complete replay order, or a healthy Supabase branch.

## 2. Recovery objectives

1. Restore a complete, deterministic, version-addressable migration source set for the Testing ledger.
2. Establish the exact source body for each applied version, with evidence of bytes, SHA-256, source commit/PR and provenance.
3. Identify dependencies and ordering, including intentional aliases, Testing-only migrations and duplicate-name versions.
4. Reproduce the intended Testing schema on a disposable isolated database without touching hosted Testing or Production.
5. Determine whether the hosted workflow can recognize the reconciled migration directory without altering hosted migration history.
6. Keep all business data, user identities, rights records, title state, entitlements and audit history intact.

## 3. Required evidence package before any repair

Create and review a version-by-version reconciliation record for all 247 entries. Each row must include:

- Exact remote version and ledger name.
- Exact canonical expected filename (timestamp prefix must match the remote version).
- Source repository path, commit SHA, PR number and Git blob SHA, if found.
- Remote reconstructed statement byte count and SHA-256, when statements are present.
- Source file byte count and SHA-256.
- Comparison result: exact, normalized-only, mismatch, NULL/unavailable, or unresolved.
- Whether the source is Testing-specific, shared, or a historical alias.
- Dependencies and ordering evidence.
- Confidence and reviewer sign-off.

For NULL statement rows, require a trustworthy independent source such as the exact merged PR commit, release artifact, immutable backup or a documented migration archive. A matching filename or table shape is insufficient.

For the 26 mismatching candidates, retrieve and compare the complete source and ledger SQL. Determine whether differences are harmless formatting, substantive edits, wrapper migrations, or unrelated bodies. Do not accept an MD5 mismatch as equivalence. Use SHA-256 for final body identity.

For the 15 unresolved entries, search historical branches, closed/open PRs, commit trees, CI artifacts and authorized backups. If the original SQL cannot be recovered, classify it as unresolved and stop; do not synthesize a replacement migration from the current schema.

## 4. Proposed staged recovery workflow

### Phase A — read-only evidence completion

1. Freeze the 247-row inventory as a dated evidence snapshot; preserve PR #1238 and its CSV.
2. Reconcile every prior 178-entry manifest row against the current Testing ledger, not merely the 69 additional rows.
3. Resolve the 26 candidate mismatches by obtaining authoritative SQL and calculating byte counts and SHA-256 on both sides.
4. Obtain independent source evidence for all five NULL-statement entries.
5. Continue searching for the 15 unmapped entries. Record unsuccessful searches and the exact search scope.
6. Build a dependency/order graph from migration SQL and historical PR order.
7. Verify the two same-name business-enquiries migrations remain separate and map to their own distinct versioned source files.
8. Review the resulting register independently. No hosted DB write is part of Phase A.

**Exit gate A:** 247/247 versions have an authoritative source body and exact filename mapping, or each unresolved entry has an explicitly approved exception path. No candidate-only or NULL-statement row may be silently promoted to verified.

### Phase B — isolated source-tree construction

1. Create a dedicated recovery branch from an explicitly approved base commit; do not alter `main`.
2. Add only source files whose exact SQL body and provenance have been verified.
3. Use each Testing ledger version as the filename timestamp. Preserve Testing-specific migrations and distinct duplicate-name versions.
4. Do not create no-op placeholders, empty files, guessed SQL, or copies of Production migrations to satisfy filename checks.
5. Keep manifest/inventory metadata separate from executable SQL. Include hashes and provenance for each file.
6. Review the complete diff to prove no application runtime, Production migration, environment, or unrelated file changes.
7. Run static checks for filename uniqueness, version uniqueness, manifest completeness, SHA-256 equality and dependency ordering.

**Exit gate B:** a deterministic Testing-only migration source set exists on an isolated branch; every file is traceable to authoritative evidence; no unexplained SQL bodies or timestamp collisions remain.

### Phase C — disposable local replay

1. Use a disposable local PostgreSQL/Supabase environment only. Never point the replay runner at hosted Testing or Production.
2. Confirm the replay runner's local-only guard before execution; reject any remote URL, non-loopback host, unexpected port, or unexpected database/user.
3. Replay the full Testing-specific sequence in exact version order into an empty disposable database.
4. Capture command output, schema dump, migration history, extension state, roles/grants, RLS, policies, triggers, functions, constraints and indexes.
5. Compare the replayed schema with a fresh read-only Testing catalog snapshot. Separate expected intentional drift from unexplained differences.
6. Run application tests and the Preview security-test matrix only after the database binding and side-effect isolation are independently proven.
7. Repeat the replay from a clean disposable database to establish determinism.

**Exit gate C:** two clean local replays succeed; no remote connection is possible; schema and security comparison results are reviewed; no missing dependency or unexpected destructive statement remains.

### Phase D — hosted Testing workflow diagnosis (read-only first)

Before any hosted repair, inspect the exact Supabase branch and GitHub integration configuration, current branch status, linked repository/ref/path, and workflow execution details. Confirm which migration directory Supabase expects and whether it compares remote history by exact timestamp prefix.

Do not infer that a corrected repository alone will fix the existing branch. The current failure may involve remote history entries absent from the checkout, branch state, integration ref/path, or prior history operations.

A read-only preflight must prove:
- Exact hosted project and branch identifiers.
- Exact GitHub repository, branch/ref and migration directory used by the workflow.
- No Production project or branch is selected.
- Current branch status and whether it contains data that must be retained.
- A verified backup/recovery point exists and is restorable.
- No customer-facing Preview deployment can accidentally bind to Production.

**Exit gate D:** root cause and exact target are documented; recovery method is reversible or has a tested restore path; all affected data and services are identified.

### Phase E — separately authorized hosted Testing recovery

This phase is **not authorized by the current approval**. Before requesting approval, present one exact operation plan, including:

- The exact Supabase project/branch IDs and current status.
- Exact commands/API actions and migration versions affected.
- Whether the action writes migration history, applies DDL, changes branch state, or discards data.
- A pre-change backup and tested restore procedure.
- Expected downtime and impact on Preview environments, identities, fixtures and test records.
- Rollback decision points and objective stop conditions.
- Post-operation verification queries and workflow run identifiers.

Preferred order of consideration:
1. Correct the isolated repository source mapping and verify workflow behavior in a disposable branch/environment.
2. If the hosted Testing branch can be safely repaired in place without losing data, propose that narrowly scoped method with a tested rollback.
3. Consider branch recreation/reset only if the branch is proven disposable or a complete restore has been tested, and only after explicit separate approval. Never reset by default.

Do not use migration-history repair commands to mark versions applied or reverted merely to make the workflow green. Any history change must be justified by the exact schema state and authoritative SQL evidence.

## 5. Data protection and rollback

### Data that must be protected

- Testing application records and test fixtures.
- Authentication users, identities and sessions.
- Studio/Creator memberships and role assignments.
- Title, ownership, rights, Legal, QC and licensing evidence.
- Orders, settlements, entitlements and finance/audit records.
- DIT ingest metadata, object references, manifests and verification records.
- Supabase Auth, Storage metadata, secrets/configuration and project integrations.

### Backup and restore requirements

Before any hosted write:
- Produce a consistent database backup or branch snapshot using a supported Supabase mechanism.
- Record project ID, branch ID, timestamp, PostgreSQL version and backup identifier.
- Confirm that backup coverage includes required schemas and data, and separately account for Auth/Storage/configuration if not included.
- Test restoration to a separate isolated target.
- Record a pre-change schema/catalog snapshot and migration ledger export.
- Confirm the restore operator and stop/rollback authority.

If a backup cannot be restored and validated, the hosted recovery is BLOCKED.

### Rollback triggers

Stop immediately if:
- The target project/branch/ref is ambiguous or resolves to Production.
- Any source body hash or version mapping is unexplained.
- A migration contains destructive or externally visible operations not covered by the approved plan.
- The backup is missing, incomplete or untested.
- Replay fails, schema drift appears, or data counts change unexpectedly.
- The workflow proposes to apply migrations rather than only reconcile source history, contrary to the approved operation.
- Auth, RLS, grants, API exposure, external integrations or customer-facing behavior changes unexpectedly.

Rollback means restoring the verified pre-change snapshot or reverting the isolated repository branch, as appropriate. Do not attempt an improvised reverse migration against hosted Testing.

## 6. Acceptance and release gates

| Gate | PASS evidence required | Current status |
|---|---|---|
| 247-row inventory | All versions accounted for with source/provenance | PARTIAL |
| Exact source identity | SHA-256 and byte-count evidence for all 247 bodies | NOT VERIFIED |
| Duplicate/alias handling | Distinct versions preserved; mappings proven | PARTIAL |
| Dependency/order | Complete reviewed dependency graph | NOT VERIFIED |
| Isolated replay | Two clean deterministic local replays | NOT VERIFIED |
| Testing branch recovery | Exact branch status and recovery completed under separate approval | BLOCKED |
| Preview DB binding | Exact Preview-to-Testing binding verified, Production excluded | NOT VERIFIED |
| Side-effect isolation | No real mail, payments, OCI, publication or playback | NOT VERIFIED |
| Authenticated multi-role E2E | Synthetic cross-tenant tests with evidence | NOT VERIFIED |
| Production security posture | Leaked Password Protection and outstanding security gates resolved | BLOCKED |
| Production release | Independent complete release evidence | HOLD / NO-GO |

A green GitHub build or a successful local replay does not, by itself, clear hosted Testing recovery, Preview security E2E, or Production release.

## 7. Immediate next actions within current authorization

The following preparation work is permitted without touching hosted databases:

1. Complete source/provenance resolution for all 247 entries.
2. Produce a versioned Testing-only source manifest and hash inventory.
3. Review the full migration dependency/order graph and flag destructive or external side effects.
4. Design a disposable local replay harness and document its hard local-only connection guard.
5. Prepare read-only hosted branch/configuration preflight questions and backup/restore acceptance criteria.
6. Present the exact Phase E operation proposal for separate approval only after Phases A–D evidence is complete.

## 8. Non-negotiable architecture boundary

**Bridge authorizes → Loop delivers.** Testing migration recovery must not grant storage entitlements, title ownership, film rights, publication, delivery or playback. Storage, billing, DIT, rights/legal/QC, publication and Loop consumer entitlements remain separate control domains.

No action in this plan changes Production. No action in this plan authorizes merge, deployment, publication or playback.
