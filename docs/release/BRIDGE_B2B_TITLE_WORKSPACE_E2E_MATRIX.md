# Crayons Bridge B2B Title Workspace — E2E Audit Matrix

## Release rule

This checklist is for Testing/Preview only. Do not promote or merge to Production until every required scenario is executed against the exact reviewed commit and independently reviewed. Never use real film ownership, QC, rights, payment, entitlement, or publication records as test fixtures.

## UX scope in this change

- Shared title cards remain the common gallery view for Creator, Studio, and Super Admin title listings.
- Title operations are collapsed by default in the title detail workspace. The operator opens the panel when they need Prepare, Business, Distribution, or Revenue actions.
- The workflow controls and server-side permissions remain unchanged. Opening the panel is not an approval or publication action.

## Creator and Studio submission checks

| Scenario | Expected result | Status |
|---|---|---|
| Creator opens Creator workspace | Only titles returned for that authenticated Creator are shown in the shared poster gallery | NOT RUN |
| Studio opens Studio workspace | Only titles returned for that authenticated Studio/organization are shown in the shared poster gallery | NOT RUN |
| Creator creates a finished-film submission | New title is DRAFT and linked to the authenticated Creator | NOT RUN |
| Studio creates a finished-film submission | New title is DRAFT and linked to the authenticated Studio/organization | NOT RUN |
| Creator/Studio uploads required media | OCI upload is Testing-prefix scoped; file is not Ready until server verification succeeds | BLOCKED — OCI Preview credentials/scope not verified |
| Creator/Studio uploads ownership/legal evidence | Document is linked only to the uploader's own account/organization; verification state is visible | NOT RUN |
| Creator/Studio submits owner package | One immutable package version, one queue entry and one deduplicated notification; no rights/QC/publication side effect | NOT RUN |
| Creator attempts another account's title/document | Server denies access | NOT RUN |
| Studio member outside title's organization attempts access | Server denies access | NOT RUN |

## Super Admin review checks

| Scenario | Expected result | Status |
|---|---|---|
| Super Admin opens title gallery | Poster-led cards show current lifecycle status; no guessed totals on query failure | NOT RUN |
| Super Admin opens a title | Metadata, assets, workflow status and audit trail refer to the same title ID | NOT RUN |
| Title operations panel initial state | Operational forms are collapsed; no writes occur until an explicit action | CODE CHANGE — CI REQUIRED |
| Super Admin expands operations | Prepare, Business, Distribution and Revenue stages are available | CODE CHANGE — CI REQUIRED |
| Super Admin reviews owner package | Evidence is readable only with required AAL2 and no claimant self-review | NOT RUN |
| Super Admin accepts intake | Intake event only; does not approve QC, legal, rights or publication | NOT RUN |
| Super Admin legal review | Requires evidence, review note and AAL2; claimant/organization conflict remains denied | NOT RUN |
| Super Admin QC review | QC decision binds to current master/artwork; does not create rights | NOT RUN |
| Super Admin creates license draft | Draft only; no automatic legal approval or Loop publication | NOT RUN |
| Super Admin publishes to Loop | Only a valid, approved, unexpired grant and all title release gates permit publication | NOT RUN |

## Cross-role and security checks

- Run separate authenticated Creator, Studio and Super Admin sessions.
- Verify AAL2 is required for privileged Super Admin reads and writes.
- Verify cross-account title reads, document downloads, membership changes and workflow actions are denied.
- Verify a Creator/Studio claimant cannot approve their own ownership or legal package.
- Verify retrying owner submission does not duplicate package versions, queue entries or notifications.
- Verify all privileged decisions create audit events.
- Verify no client role or UI visibility state can override server-side RBAC.

## Integrations and playback checks

| Integration | Required evidence | Status |
|---|---|---|
| Testing PostgreSQL | Super Admin read-only `SELECT 1` from the Preview deployment | NOT RUN |
| Supabase Auth | Testing Auth health endpoint and separate role sessions | NOT RUN |
| OCI | Testing-prefix scoped bucket access, signed upload/download, checksum/verification and protected playback | BLOCKED — credentials and scope confirmation not present on this branch |
| Hostinger SMTP | Controlled Testing email sent by this deployment and actual mailbox receipt | BLOCKED — SMTP credentials not present on this branch |
| Razorpay | Test Mode API access and synthetic test-order/webhook flow; no live charge | BLOCKED — Test Mode credentials/access not verified |
| Bridge → Loop | Positive and negative publication fixtures, revoked/expired/out-of-territory grant denials, protected playback | NOT RUN |

## Promotion gates

- [ ] Exact PR head and Preview deployment SHA match.
- [ ] Build, typecheck, lint, unit tests and migration replay pass on the exact head.
- [ ] Creator and Studio happy-path plus negative authorization E2E pass.
- [ ] Super Admin AAL2 E2E and cross-account denial E2E pass.
- [ ] Owner submission idempotency and notification deduplication pass.
- [ ] QC, legal, rights, payment, entitlement and publication gates pass positive and negative tests.
- [ ] OCI protected playback passes using OCI only.
- [ ] Hostinger email receipt and Razorpay Test Mode checks pass.
- [ ] Independent security review is recorded.
- [ ] Explicit Production release approval is obtained.

Production remains HOLD until all boxes above are completed and reviewed.
