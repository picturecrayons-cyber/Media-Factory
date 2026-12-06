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

## 2026-12-06 Testing schema reconciliation

Read-only inspection of Supabase Testing project `jbymleftneggcgutlcqu` confirmed the current Loop schema uses:

| Area | Current Testing schema | Required application behavior |
|---|---|---|
| Loop title runtime/year | `runtime_minutes`, `release_year` | Do not query legacy `duration_minutes`, `year` columns |
| Loop title artwork | `poster_url`, `backdrop_url` | Do not query legacy `poster_path`, `backdrop_path` columns |
| Loop listing flags | `is_listed`, `is_published` | Public reads must require both flags |
| Loop publication state | Uppercase values such as `AUTHORIZED`, `SUSPENDED`, `REVOKED` | Writes and predicates must use schema-supported uppercase values |
| Loop consumer profiles | `loop_viewer_profiles` | Use `display_name`, `is_kids`, `is_primary`; no PIN column |
| Watch progress | `loop_watch_progress.profile_id`, `title_id` | Scope reads/writes to the active viewer profile |
| Watchlists | `loop_watchlists.profile_id`, `title_id` | Use plural table and profile-scoped unique key |
| TVOD entitlements | `loop_user_tvod_entitlements.title_id`, `access_type`, `status` | Only active, unexpired entitlements may grant access |

Bridge publication and Loop catalogue query plans were validated against Testing using read-only SELECTs and `EXPLAIN`; no INSERT/UPDATE statements were executed. Testing currently contains zero Loop title records, so positive publication and protected-playback cases require isolated fixtures and must not use real titles.

The Super Admin Auth directory query executes against Testing. The read-only aggregate currently returns 4 Auth accounts, 2 verified identity links and 2 accounts requiring review. The Preview UI must still be tested with an authenticated Super Admin AAL2 session; the static AAL2 label is not proof of session assurance.

## Current release status

- Main CI gate: PASS (build, TypeScript, ESLint, unit tests, secret scan and legacy-dump guard).
- Disposable PostgreSQL workflow: PASS.
- Supabase migration replay: still running at the latest recorded check.
- Creator, Studio and Super Admin authenticated browser E2E: NOT YET RUN on the latest Preview deployment.
- OCI upload/protected playback, Hostinger SMTP, Razorpay Test Mode and independent security review: NOT VERIFIED.
- Production: HOLD — NOT CERTIFIED. No Production data, deployment, rights or publication state was changed.


## 2026-12-07 authenticated Preview evidence and ownership reconciliation

The following results were observed on the Bridge Testing Preview from authenticated Creator, Studio and Super Admin workspaces. These are access/data-load confirmations, not full end-to-end submission or negative authorization certification.

| Scenario | Observed evidence | Status |
|---|---|---|
| Creator workspace | Authenticated Creator dashboard loaded; server-scoped query returned 2 DRAFT titles and recent activity | CONFIRMED — access and read path only |
| Studio workspace | Authenticated Studio dashboard loaded; 4 DRAFT titles returned; read-only roster showed one active Studio owner | CONFIRMED — access and read path only |
| Super Admin workspace | Authenticated Super Admin dashboard loaded; 3 configured title records shown, all DRAFT | CONFIRMED — access and read path only |
| Super Admin AAL2 | Security page showed authenticator enrolled and current session AAL2 verified | CONFIRMED on the observed session |
| Super Admin People & Access directory | Authenticated directory page and full pagination not yet rechecked after latest session refresh | NOT VERIFIED |
| Creator / Studio submission and evidence | No submission or evidence-write E2E was performed | NOT RUN |
| Cross-account / cross-organization denial | No negative browser/API attempts were performed | NOT RUN |

### Read-only ownership audit finding

Testing SELECTs comparing the visible title IDs with their linked Bridge profiles show that the different Creator, Studio and Super Admin title counts belong to different user/organization scopes; they must not be forced to match.

A separate exception was found: three DRAFT titles (Pranayam 1947, Malayalakkara Residency, Jananam 1947 Pranayam Thudarunnu) have owner_account_type=studio while the linked Bridge profile is independent_creator; the title rows have no owner organization while the profile is linked to StreamVista OPC Pvt Ltd. A fourth Testing title has a similar account-type/organization metadata discrepancy. For these three film records, the linked profile, verified Bridge↔Loop identity link and active owner membership were present in the read-only checks, but the title-to-profile metadata is inconsistent. Identity-link status for other Creator test profiles is tracked separately and is not treated as a title ownership mismatch.

No ownership, organization, QC, rights, entitlement, payment, or publication fields were changed. These exceptions must be resolved only from verified chain-of-title and organization authorization evidence. Until then, affected titles remain ineligible for release. The new Super Admin ownership reconciliation panel is read-only and reports these exceptions without applying corrections.

### Remaining external and negative-test gates

- Cross-account and cross-organization denial tests remain NOT RUN.
- Owner-package submission idempotency and Super Admin queue verification remain NOT RUN.
- OCI Primary ingest remains blocked until the dedicated Testing identity, bucket and bridge-testing/ prefix restrictions are provisioned and independently confirmed.
- Hostinger SMTP receipt, Razorpay Test Mode order/webhook fulfillment and protected Loop playback remain NOT VERIFIED.
- Independent security review and formal PR approval remain outstanding.
- Production remains HOLD — NOT CERTIFIED.


## 2026-12-07 role-based MFA enforcement

### Policy

| Bridge role | Authenticator policy |
|---|---|
| Creator / Studio / Buyer / Investor account without a privileged internal role | Optional |
| Internal Viewer | Optional |
| Admin | Mandatory AAL2 |
| QC Reviewer | Mandatory AAL2 |
| Legal Reviewer | Mandatory AAL2 |
| Finance | Mandatory AAL2 |
| Super Admin | Mandatory AAL2 — existing requirement preserved |

### Enforcement

- A shared server/client-safe role policy defines which internal roles require MFA.
- Server-side `requireVerifiedActor` rejects privileged internal-role requests unless the authenticated Supabase assurance claim is AAL2.
- JWT-backed internal AAL2 assertions apply to Admin, QC Reviewer, Legal Reviewer, Finance and Super Admin where used by protected server actions.
- The Security page explains whether MFA is required or optional for the signed-in role.
- Enrolling MFA never grants an internal role.
- Read-only Viewer remains optional; a later promotion to a privileged role requires AAL2 before protected operations work.

### Verification required

- Unit tests cover all privileged roles, Viewer and ordinary accounts.
- Exact-head build, TypeScript, ESLint and full unit/regression CI must pass.
- Authenticated Preview tests must confirm Creator/Studio/Buyer workflows work at AAL1 while privileged internal actions reject AAL1 and pass at AAL2.
- No Production role grants, factor enrollment, session changes or environment changes are performed by this implementation.

Production remains HOLD — NOT CERTIFIED.
