# Crayons Bridge — Four-Segment Production Migration and Release Plan

Status: prepared for review; not executed. Production has not been queried or modified as part of this plan.

## Scope

- PR: #1174 — four-segment tenant foundation.
- Testing migrations:
  - `20261211120000_bridge_organization_tenant_types.sql`
  - `20261211123000_bridge_buyer_investor_organization_scopes.sql`
- Production target: Supabase project `mlmgugivsyoxzdgwkbpu`.
- No Production migration, merge, deployment, rights change, payment change or Loop publication is authorized by this plan.

## Release gates before scheduling

1. Latest exact-head CI, migration replay and PostgreSQL workflows all pass on the final PR head.
2. Genuine Buyer and Investor test identities and active organization memberships are provisioned through approved onboarding; no fabricated users or memberships.
3. Authenticated Buyer, Investor, Studio and internal Reviewer cross-tenant tests pass, including negative tests for another tenant, inactive membership and inactive/mismatched organization.
4. QC Reviewer identity and reviewer separation tests are complete.
5. Independent security reviewer signs off on code, database grants/RLS, identity resolution, tenant isolation and evidence.
6. Supabase Auth leaked-password protection warning is resolved or explicitly risk-accepted by the security owner.
7. Production preflight is completed read-only and compared against the tested migration assumptions.
8. A fresh Production backup/snapshot and recovery owner are confirmed.
9. User separately authorizes PR merge and Production release.

## Production preflight — read only

Before applying anything, inspect the Production schema and migration ledger without writing:
- Confirm the exact versions and structures of `bridge_organizations`, `bridge_deals`, `bridge_investment_agreements` and `bridge_title_investors`.
- Confirm organization IDs, existing classifications, row counts, foreign keys, indexes, RLS state, policies and grants.
- Confirm whether `organization_type` already exists and whether any existing values would be changed by migration 1.
- **Classification hold:** do not silently reclassify Crayons Bridge or StreamVista OPC Pvt Ltd. If Production lacks the column, migration 1 currently assigns `internal` to the StreamVista legal-name match and `studio` to other legacy organizations. Obtain explicit approval of the intended Production classifications before running that migration; do not infer them from this Testing result.
- Confirm that the Production schema matches the disposable replay and Testing read-back assumptions. Stop on drift.

## Controlled migration order

Only after the gates and separate release authorization:
1. Take and verify a recoverable Production backup/snapshot.
2. Apply `20261211120000_bridge_organization_tenant_types.sql` only after resolving the classification hold.
3. Read back all organization classifications and confirm no unintended changes.
4. Apply `20261211123000_bridge_buyer_investor_organization_scopes.sql`.
5. Verify the three nullable organization columns, foreign keys, indexes, RLS policies, RLS enabled state and absence of browser-role grants.
6. Verify row counts and existing deal/agreement/investor records are unchanged; do not backfill tenant IDs without verified ownership evidence.
7. Deploy the approved application revision only after PR merge and a separately approved Production deployment.
8. Run authenticated smoke tests and monitor database, application and authentication logs.

## Rollback and recovery

- These migrations are additive. Prefer application rollback/feature disablement while leaving additive columns and indexes in place.
- Do not drop columns or constraints as an automatic rollback; they may contain valid tenant assignments after deployment.
- If database corruption or unintended data mutation is detected, stop writes and use the verified backup/recovery procedure under the incident owner.
- Never restore Testing data into Production.
- Keep Crayons Bridge as the publication authority; do not change film rights, QC/Legal decisions, payments, entitlements or Loop publication as part of this migration.

## Current status

- Testing migrations: applied and read-back verified.
- Production: untouched.
- PR #1174: Draft, open and unmerged.
- Authenticated Buyer/Investor/QC test identities: incomplete.
- Independent security sign-off: pending.
- Production release: not certified and not authorized by this document.
