# Crayons Bridge — First Email Implementation Workplan

Date: 2026-12-04
Source: inbox review received 2026-12-03
Repository: picturecrayons-cyber/Media-Factory

## Scope

Complete the findings in the first email without creating a duplicate app, backend, or schema, and without changing Production data or publication eligibility.

## Existing work to consolidate

- PR #1010: Creator/Studio workspace loading, request timeouts, retry states, and user/organization-scoped cache work.
- PR #1033: separate finished-film/concept workflows and hide explicitly TEST-classified records from Studio/DIT.
- Both PRs are Draft and unmerged. Recorded exact-head GitHub CI and PostgreSQL onboarding runs succeeded; authenticated browser role-isolation, slow-service retry, and final release certification remain open.

## Required implementation and verification

### P0 — Loading reliability and cache isolation
- Reconcile #1010 and #1033 before modifying shared gallery components.
- Scope title query cache by authenticated actor, role/workspace and organization; scope poster/asset cache by actor and title.
- Apply bounded request handling and explicit retry/error/empty states to titles, posters, member roster and DIT sessions.
- Do not show false transfer progress or imply poster verification where there is no verified asset result.
- Verify independent Creator, Studio and Super Admin sessions cannot reuse cached title or asset data.

### P0 — Buyer publication reconciliation
- Trace Buyer catalogue reads through the existing Bridge buyer-visibility/publication evaluator.
- Compare the LICENSING READY Studio state with the stricter Buyer publication requirements.
- Return only explicitly authorized, non-revoked, currently eligible titles; keep QC, Legal, rights windows, territory, language, exploitation, package and delivery gates authoritative.
- Add read-only diagnostic coverage/tests for each failed gate.
- Do not infer publication permission from status alone and do not mutate any title, rights, QC, Legal, payment, entitlement or Loop publication row.

### P0 — Test-data separation
- Use the canonical record_classification field only; do not infer test status from title names.
- Ensure TEST fixtures are excluded consistently from ordinary Creator/Studio galleries, concepts, DIT selectors and buyer-facing catalogue.
- Preserve access to test fixtures for authorized internal QA through an explicit internal-only path.
- Do not delete, rename, mass-classify or archive records without a separately reviewed data operation.

### P1 — Customer-facing copy
- Replace implementation/debug explanations with clear user-facing descriptions.
- Do not claim services, file sizes, processing percentages, payout statements or verified progress unless connected evidence supports them.
- Keep unsupported production/schedule/statement/insights modules clearly marked as unavailable or coming soon.

### P1 — Buyer lead capture
- Add an inquiry CTA to the empty Buyer catalogue.
- Reuse an existing authenticated lead/prospect intake endpoint/table if its schema and authorization can be established.
- Otherwise present an explicitly non-submitting contact path only after confirming a business-controlled destination; do not invent an email address or silently collect buyer data.
- Never bypass publication or payment gates.

### P1 — Statements / settlement
- Keep Creator Statements hidden/unavailable until a verified settlement ledger exists.
- Inspect the existing finance/settlement schema and role permissions before connecting any read view.
- Manual evidence upload must be private, audited and title/owner scoped; never represent a file upload alone as a reconciled payout.

## Release gates

- Exact-head typecheck, lint, unit tests, build, secret scan and PostgreSQL workflow.
- Authenticated cross-role and cross-organization E2E on isolated Testing Preview.
- Negative tests for unpublished titles, expired/revoked rights, territory/language mismatch, missing Legal/QC evidence, TEST fixtures and buyer/creator/Studio cache isolation.
- Independent security review.
- No merge, Production migration, Production deployment, title rights approval, QC/Legal approval, licensing approval, publication, payment, entitlement, or data cleanup as part of this workplan.
- Production remains HOLD / NOT CERTIFIED until all established certification gates pass.