# Production Founder Two-Gate Release — Pranayam 1947 (Telugu)

## Scope

This focused release is based directly on `main`. It is separate from PR #1158, which also contains Studio/DIT and broader reviewer-workspace changes.

The additive migration creates an append-only audit table for two Founder acknowledgements:
- `OWNERSHIP`
- `LEGAL_SCOPE`

The table is private to server-side access. Browser roles receive no table privileges. The service role can read and insert; update/delete/truncate are revoked. A database trigger rejects update and delete operations.

## Explicit non-effects

The migration does not:
- change `bridge_rights_grants.status`;
- create or update `bridge_title_licenses`;
- change title lifecycle or language;
- create entitlements or payments;
- authorize, activate, revoke or publish a Crayons Loop title;
- record any Founder approval.

## Production preflight findings (read-only, 2026-12-12)

- Canonical Production project: `mlmgugivsyoxzdgwkbpu`, ACTIVE_HEALTHY.
- Pranayam 1947 title ID: `f15e0a5385aaf8365f6ad730de747da0`.
- Canonical title language: Telugu.
- Lifecycle: `LICENSING_READY`.
- Four rights grants exist: one `VALID`, three `DRAFT`.
- All four grant records currently carry Malayalam language scope.
- The linked owner profile is a verified Studio account whose internal role is currently `legal_reviewer`. Do not silently change this role or infer Founder authority from account ownership.

## Required application integration before deployment

The server workflow must:
1. require a verified, authenticated Founder/Super Admin identity;
2. validate ownership declaration evidence before Gate 1;
3. require Gate 1 to be recorded by the same user before Gate 2;
4. validate exact title language, rights territory, platform, exploitation model, exclusivity, dates and revenue split before Gate 2;
5. bind each approval to an immutable scope snapshot and expose stale approvals as needing reconfirmation;
6. append an audit event;
7. never activate rights or publish to Loop.

The Production identity mapping must be explicitly reconciled by an authorized administrator before Founder UI testing. Do not elevate the current Legal Reviewer profile automatically.

## Release sequence

1. Review this migration and the focused application integration.
2. Run exact-head CI, migration replay against a Production-schema clone, PostgreSQL tests, TypeScript, lint and security checks.
3. Verify authenticated Founder access and negative authorization cases in Preview against a Production-schema-compatible test database.
4. Have an independent security reviewer approve the PR.
5. Apply the migration to Production only under the approved release procedure, after backup/restore readiness and exact migration-head verification.
6. Deploy the focused application change and verify the audit workflow in Production without submitting either gate.
7. Record Gate 1 and Gate 2 only after the Founder has reviewed the actual ownership evidence and executed Telugu-language agreement. Rights activation and Loop publication require separate authorization.

## Current release boundary

This PR is a review candidate only. No Production migration, code deployment, role change, Founder approval, rights grant activation, licence activation or Loop publication is performed by this branch.
