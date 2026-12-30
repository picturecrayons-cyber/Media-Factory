# Bridge Business Enquiry workflow — certification runbook

## Purpose and boundaries

This runbook defines the evidence required to certify the public Bridge business-enquiry workflow and its Admin review path. It is separate from the product-code schema repair in PR #1676.

This document and its tests do not submit a production enquiry, update a production record, apply a migration, send an email, approve rights, or authorize a deployment. Production remains HOLD / READ-ONLY / NO-GO unless the Founder separately authorizes a specific production action.

## Migration-history reconciliation

- The authoritative historical Production ledger snapshot contains 106 entries dated 2026-12-14.
- `20261229140000_bridge_business_enquiry_product_code.sql` and `20261231002000_bridge_business_enquiry_product_code_repair.sql` are post-snapshot candidates, not members of that 106-entry ledger.
- The repair migration is intentionally idempotent (`ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, repeatable column comment).
- Candidate source checksums and local-only replay are recorded separately from the Production manifest.
- The reported Production version `20261230185756` must be reconciled against a fresh, read-only export of `supabase_migrations.schema_migrations` and the exact SQL statement stored for that version. Do not infer that the repository filename `20261231002000_...` is equivalent to the Production version.
- Do not add either candidate to the 106-entry historical manifest or mark it applied without authoritative ledger evidence. Do not run `db push`, `migration repair`, or any hosted replay as part of this workflow.

## Required Preview runtime evidence

Use a dedicated, disposable test identity and a Preview deployment whose commit SHA is recorded. Do not use a real customer, a production identity, or a live production endpoint.

1. Public intake:
   - Submit a valid enquiry with a unique test marker and selected product code.
   - Confirm one row is persisted with normalized email, expected category/type, product code, source, NEW status, and test submitter mapping where authenticated.
   - Confirm the UI displays success only after the server action resolves.
   - Verify duplicate/rate-limit, honeypot, malformed email, short message, and invalid enum inputs fail safely.
2. Admin read:
   - Sign in as a verified Admin or Super Admin test identity.
   - Confirm the saved row appears once in the queue and its product code resolves to the expected catalogue label.
   - Confirm an unverified user, Creator, Studio, Buyer, Investor, and non-admin internal role cannot read the private queue.
3. Assignment and status:
   - Assign only to a verified internal Bridge profile.
   - Confirm assignment to an unknown, unverified, or external account is rejected.
   - Change NEW to IN_REVIEW, then QUALIFIED or CLOSED; confirm returned values persist after reload.
   - Confirm a second update is reflected without duplicate records.
4. Audit:
   - Verify each successful Admin update writes `business_enquiry.updated` with the correct entity ID, actor user ID, prior status, new status, and assignment flag.
   - Verify rejected updates do not create success audit events.
   - Distinguish dashboard quote requests (`revenue.quote_requested`) from Admin enquiry updates; one action is not evidence of the other.
5. Isolation and cleanup:
   - Verify direct anon/authenticated table access remains denied.
   - Use only test data. Remove test records only in the disposable Preview database and only through the approved test cleanup path.
   - Save request/response evidence, deployment SHA, actor role, timestamps, and audit-event IDs. Redact email addresses and tokens in the evidence bundle.

## Certification decision

The workflow is certified only when the exact-commit CI run passes, the matching Preview deployment is available, all required test identities can authenticate, and each test above has recorded evidence. Schema presence, a public HTTP 200, a historical enquiry, a quote-request event, or a successful isolated migration replay is not a substitute for this end-to-end evidence.

Until then: public intake runtime E2E = NOT VERIFIED; Admin read/update/audit E2E = NOT VERIFIED; Production migration application = NOT AUTHORIZED.
