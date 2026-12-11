## Purpose
Complete Studio DIT and Production Operations in the canonical Media-Factory repository, reusing the existing DIT Agent, title ownership model, Studio memberships, OCI adapter, audit ledger, delivery records and verified financial sources.

Preview-only implementation workstream. This does not certify Production.

## Scope
1. **DIT Agent hardening and E2E:** Reuse the existing DIT component/server actions/schema. Test manifest registration; Primary upload; Primary read-back; independent Recovery copy and read-back; exact size/SHA-256 checks; file-level evidence; sign-off locking. Add durable retry/resume after refresh, per-file progress and failed-file retry without re-uploading verified files. Validate normalized manifest paths, sizes and checksums. Every server action must enforce verified actor, active Studio organization membership (owner/admin/producer/dit), Studio-owned finished-film scope and signed-off lock. Keep OCI credentials server-side and Primary/Recovery buckets distinct.
2. **Production workspace:** Add title-scoped production plans/milestones, schedule events (date/time/location/status/notes), call sheets attached to shoot days, crew assignments and role/status, links to existing DIT sessions, storage verification and delivery records. Use additive schema only where needed. Every read/write must be organization-scoped and server-authorized. Owner/admin/producer manage schedule; DIT handles ingest and relevant camera/shoot details; ordinary members have no elevated access.
3. **Statements:** Reuse canonical licensing, settlements, TVOD reconciliation snapshots/evidence, finance ledger, provider fees and tax data. Studio owner/admin read only their organization's verified statements. Distinguish gross receipts, recorded fees, verified taxes, contractual allocation, paid/settled and pending evidence. Do not infer tax, calculate unsupported payout, create another ledger or mark settlement paid. Finance retains all settlement write authority.
4. **Insights:** Derive project/milestone status, verified DIT/storage use and verified licensing/settlement metrics from persisted canonical records. Show Pending/Not verified when evidence is missing; no fabricated totals.
5. **UX:** Reuse Gallery/title cards; open correct title workspace; concise nav Home, Projects, Production, Services, Account. Remove Coming soon cards only when the connected module works. Avoid dashboard button clutter.

## Required order
- Reconcile overlap with open PRs #1111, #1150, #1154, #1155, #1139; no duplicate work or branch overwrites.
- DIT correctness/tests, production schema/server actions, Studio UI, read-only statements, insights, Preview E2E.

## Acceptance tests
- Exact-head TypeScript, build, ESLint, unit, PostgreSQL workflows and clean migration replay.
- DIT path traversal/collision, missing/changed files, size/hash mismatch, Primary/Recovery failure, same-bucket config, retry/resume/idempotency and sign-off lock.
- Testing-only OCI upload/read-back/copy/Recovery read-back/SHA-256 E2E; never use Production credentials.
- Authenticated Owner/Admin/Producer/DIT positive and cross-org denial tests.
- Creator, Buyer, Investor, QC Reviewer, Legal Reviewer, Finance and Super Admin must not inherit unauthorized Studio schedule access.
- Statement tests prove unverified evidence is never represented as paid; Studio users cannot modify financial records.
- Preview browser tests for title gallery, schedule, call sheet, crew, DIT, statements and insights.
- Tests must not mutate Production titles/assets/rights/reviewer outcomes/publication/payments/entitlements/OCI objects.

## Release boundary
Draft / Preview only. No merge, Production deployment, Production migration or credential changes. No ownership, rights, QC/Legal decision, licensing, payment, publication or playback authorization changes. Production remains HOLD / NOT CERTIFIED.

No duplicate repository, database, storage bucket or financial ledger.