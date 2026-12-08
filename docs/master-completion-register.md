# Crayons Bridge Master Completion Register

Last verified: 2026-12-09 (UTC)
Repository: picturecrayons-cyber/Media-Factory

This register distinguishes existing Production baseline, code merged to a branch, exact-head CI, authenticated Testing E2E, and Production deployment. An open PR is not a Production feature. No record in this document grants rights, legal, QC, delivery, payment, or publication approval.

## Release rules

- Preserve the existing Crayons Loop runtime and TVOD behaviour; no Loop changes unless explicitly required and separately verified.
- Bridge authorizes; Loop delivers.
- Fail closed. Use PASS / FAIL / BLOCKED / NOT VERIFIED / NOT IMPLEMENTED.
- Never infer ownership, rights, approval, payment, entitlement, or publication from missing data.
- Production remains HOLD until exact-head CI, migration replay, authenticated role/security E2E, OCI live verification, payment Test Mode E2E, and Production smoke checks pass.
- No Production DB writes, migrations, grants, role changes, live charges, domain cutover, or deployment as part of this register update.

## 1. Existing Production baseline (historical deployment records)

| Workstream | Recorded state | Evidence / notes |
|---|---|---|
| Crayons Bridge Production | READY (historical) | Commit e845826c41f8f68fc2290a0a364ced5f579895f0 |
| Crayons Loop Production | READY (historical) | Commit af13b44d4dab20a7d4fc957cdcc1aee1b127f2b0 |
| Production Supabase | ACTIVE_HEALTHY (historical) | mlmgugivsyoxzdgwkbpu; ap-southeast-1; PG 17.6.1 |
| Testing Supabase | ACTIVE_HEALTHY (historical) | jbymleftneggcgutlcqu; ap-south-1; PG 17.11 |
| Bridge / Loop separation | Existing | No new release implied |
| Bridge → Loop publication architecture | Existing | Authorization must remain gated |
| Razorpay infrastructure | Existing | Existing title-license / service payment paths; Investor Access not yet verified |
| OCI signing / object verification | Existing code | Live per-object verification still NOT VERIFIED |
| Internal Operations /internal | Existing | New Film Verification Report NOT IMPLEMENTED |
| Investor portfolio read-only route | Existing | Investor Access request/payment/approval workflow NOT IMPLEMENTED |

Historical Production baseline does not establish that the new workstreams or open PRs are deployed.

## 2. Current open PRs and exact-head Actions status

All PRs below were fetched on 2026-12-09 and were OPEN / not merged.

| PR | Scope | Exact head | Actions observed for exact head | Status |
|---|---|---|---|---|
| #1123 | Owner / same-Studio self-review conflict guard | 341ce9cffa039e4e7b76ab242f61d41e9fdbd29a | CI PASS; Scope A PostgreSQL PASS | Code + CI PASS; OPEN / DRAFT; not deployed |
| #1120 | Commercial terms scoped to each title's approved grant | 8d6cb8f204ffb38555c063bdebee7add996cc7f7 | CI PASS; Scope A PostgreSQL PASS | Code + CI PASS; OPEN / DRAFT; not deployed |
| #1105 | Generalize Loop licensing and publication gates | 1169663d10b27852b6831b025c6731da2086e3fa | CI PASS; Scope A PostgreSQL PASS | Code + CI PASS; OPEN; not deployed |
| #1098 | Global Super Admin identity / AAL2 | 38a86dcc109ca70df0959d2e3a7ed7b11cb5d1c1 | CI PASS; Scope A PostgreSQL PASS | Code + CI PASS; OPEN / DRAFT; authenticated AAL2 E2E NOT VERIFIED |
| #1096 | Bridge HMAC media proxy for Loop | d3a306d93e277e1af9bb0051215992f1f6c3782c | No workflow runs returned for exact head | NOT VERIFIED; OCI protected-object E2E previously blocked |
| #1121 | Service revenue workflows / Studio admin identity | 37d82f09e298cff85ec832955d187d936f7304ae | CI PASS; Scope A PostgreSQL PASS | Code + CI PASS; OPEN / DRAFT; account/org repair and authenticated E2E NOT VERIFIED |
| #969 | Title Workspace / RBAC reviewer payload fixes | 49f46adc9fd9ce0bb0352571ffe8912f9e609170 | No workflow runs returned for exact head | Exact-head CI NOT VERIFIED; authenticated role scope tests NOT VERIFIED |
| #968 | Explicit Finance permission for revenue reads | ac4577469ef2589ffb1455da378d5f233ecbddc4 | CI PASS; Scope A PostgreSQL PASS | Code + CI PASS; OPEN / DRAFT; authenticated Finance E2E NOT VERIFIED |
| #970 | Creator / Studio submission intake | 86f2159c864b5a818abdbddfc5a9e931dec64039 | No workflow runs returned for exact head | Exact-head CI NOT VERIFIED; authenticated submission, mail and Razorpay Test Mode E2E NOT VERIFIED |
| #966 | Story & Concept Sales backend lifecycle | cada1dab5a0a4eb3af0fdf8ca80f665b31d4a697 | No workflow runs returned for exact head | Exact-head CI NOT VERIFIED; payment/auth/Finance E2E NOT VERIFIED |

Do not carry a PASS from an older commit to a newer head. Re-run CI against the current exact head before merge.

## 3. Existing workflow foundations (existence is not certification)

- Creator / Studio / Buyer account flows.
- Super Admin / Internal Operations access structure.
- Title workspace, title records and metadata.
- Assets, asset versions, posters and masters.
- Creator documents, Studio files and title-document links.
- QC cases, legal cases, rights grants.
- Destination packages and Loop publication records.
- Audit logs.
- DIT Agent ingest foundations.
- OCI Primary / Recovery verification functions.
- Razorpay order / payment verification infrastructure.
- Investor portfolio read-only route.
- Existing /internal Operations area and Admin Workstations loader.

## 4. Film inventory — historical Production read-only counts

| Title | Bridge assets | Production files | Linked title documents |
|---|---:|---:|---:|
| Jananam | 28 | 6 | 1 |
| Pranayam 1947 | 14 | 3 | 0 |
| Malayalakkara Residency | 11 | 10 | 0 |

A zero linked-document count is not evidence that documents do not exist elsewhere. Full Accounts / Files / OCI reconciliation remains NOT VERIFIED.

### Title-level evidence status

- Jananam: QC PASSED and 7/7 storage checks were historically reported; legal ownership declaration remains pending; rights grant draft / no active window; title is not authorized for Loop publication.
- Pranayam 1947: Crayons / Abijith association recorded; Telugu dub rights NOT VERIFIED; title is not authorized for Loop publication.
- Malayalakkara Residency: K. M. Mathew / New Darsan ownership claim requires evidence; title is not authorized for Loop publication.

Do not create or infer missing ownership, rights, signatory, legal, QC, delivery, or commercial records.

## 5. Security and authenticated Testing gates

| Gate | State |
|---|---|
| Global Super Admin identity = picturecrayons@gmail.com | Implementation PR #1098 OPEN; authenticated AAL2 E2E NOT VERIFIED |
| abijithasokan@crayonspictures.com remains separate Studio owner / Legal Reviewer identity | Must not be promoted to Super Admin; conflict-of-interest restrictions required |
| Owner / same-Studio self-review denial | PR #1123 exact-head CI + PostgreSQL PASS; authenticated Testing E2E NOT VERIFIED |
| Legal Reviewer title-scope tests | NOT VERIFIED |
| QC Reviewer title-scope tests | NOT VERIFIED |
| Internal Admin read-only vs reviewer action separation | NOT VERIFIED |
| Finance-only revenue reads | PR #968 exact-head CI + PostgreSQL PASS; authenticated Testing E2E NOT VERIFIED |
| Creator / Studio / Buyer / Investor access separation | NOT VERIFIED |
| Legal evidence hidden from Creator / Studio / Buyer / Investor | NOT VERIFIED |
| Preview explicitly targets Testing / staging, never Production | Must be verified before preview deployment |
| Production RLS exposure concerns in legal / rights / QC records | Security blocker; NOT VERIFIED as fixed |

## 6. New required workstreams

### A. Film Internal Verification Report — NOT IMPLEMENTED

Required in the existing /internal Operations area, not a separate dashboard.

- Reconcile every title's complete assets, asset versions, files, posters, masters, metadata, linked documents, legal evidence references, and OCI object keys.
- Use complete per-title queries / pagination; do not treat the current globally capped Admin Workstations loader as complete.
- Perform OCI object existence, byte-size, content-type and SHA-256 checks where an expected digest exists; separately verify Primary and Recovery copies.
- Report evidence references, timestamps, reasons and coverage.
- Each check must return PASS / FAIL / BLOCKED / NOT VERIFIED.
- A report is diagnostic only. It must not create or approve Legal, QC, Rights, Delivery, packaging, curation, license or publication decisions.
- Missing evidence and uninspected objects remain NOT VERIFIED.

### B. Investor Access request / checkout / approval — NOT IMPLEMENTED

- Approved one-time processing fee: ₹999 + 18% GST = ₹1,178.82.
- Card / UPI-GPay only where Razorpay supports the chosen method.
- Server derives and verifies the exact amount, currency, order, payment signature and webhook; never trust client amount.
- Successful payment must not assign Investor role.
- Super Admin approval is a separate, audited action; invitation / provisioning occurs only after approval.
- No public Investor self-signup.
- Refund policy remains UNCONFIRMED. Do not launch real charges or publish final payment terms until the policy is explicitly decided.
- Razorpay Test Mode payment E2E remains NOT VERIFIED.

## 7. Story & Concept Sales (separate commercial workflow)

- Approved introductory fee recorded historically: ₹1,499 + GST; no subscription.
- 24/7 submissions; admin hours Mon–Fri 10:00–18:00 IST.
- Written curation outcome up to 10 working days after verified payment and complete submission.
- Refund only before review starts (previously stated policy).
- PR #966 OPEN / DRAFT; Testing records/payment/GST/webhook/auth/Finance E2E require fresh verification.
- Keep this workflow distinct from Investor Access pricing and policy.

## 8. Other outstanding operational requirements

- Authenticated role/security E2E for Super Admin, Internal Admin, Legal Reviewer, QC Reviewer, Finance, Creator, Studio, Buyer and Investor.
- OCI live verification for actual Primary and Recovery objects; no mocked OCI result substitutes.
- Razorpay Test Mode E2E for each applicable payment workflow.
- Hostinger mail E2E for applicable notifications.
- Exact-head CI for every proposed merge.
- Testing migration replay and database-target isolation.
- Production smoke verification after an explicitly approved release.
- Master Completion Register must be updated with PR, commit, CI, Testing E2E, Production deployment commit, Production verification, blockers and final status.

## 9. Release decision

**PRODUCTION HOLD / NO-GO.**

The two new workflows are not implemented. Several open PRs are not merged. Multiple exact-head CI runs are missing, and authenticated role/security, OCI live, Razorpay Test Mode and Production smoke E2E remain unverified. No title is to be marked publishable based on this register alone.

## 10. Production promotion view (simple live-app rule)

A feature is meaningful as complete only when it is deployed to the Live Crayons Bridge app and verified for the intended users. GitHub CI success alone is not completion.

| Promotion stage | Meaning |
|---|---|
| ENGINEERING PASS | Exact current PR head has required CI / database workflow checks passing |
| TESTING VERIFIED | Real authenticated Testing / Preview role and end-to-end checks pass |
| PRODUCTION PROMOTE READY | PR is reviewed, mergeable, merged to the approved release branch, migrations and release gates are cleared, and deployment is explicitly authorized |
| PRODUCTION DEPLOYED & VERIFIED | Deployed to Live Production and verified in-app with the intended Super Admin / user roles |

### Production promotion candidates — current GitHub check (2026-12-09)

| PR | Current GitHub state | Exact-head CI / PostgreSQL | Live-app promotion decision |
|---|---|---|---|
| #1123 | OPEN / DRAFT; mergeable | PASS / PASS | BLOCKED — authenticated conflict-of-interest E2E and review still required |
| #1120 | OPEN / DRAFT; mergeable | PASS / PASS | BLOCKED — real authenticated Testing E2E and independent review still required |
| #1105 | OPEN; mergeable | PASS / PASS | BLOCKED — authenticated Preview E2E still pending |
| #1098 | OPEN / DRAFT; mergeable | PASS / PASS | BLOCKED — authenticated AAL2 / role E2E still NOT VERIFIED |
| #1121 | OPEN / DRAFT; mergeable | PASS / PASS | BLOCKED — account/org and authenticated role E2E still NOT VERIFIED |
| #968 | OPEN / DRAFT; mergeable | PASS / PASS | BLOCKED — authenticated Finance E2E still NOT VERIFIED |
| #1096 | OPEN; not mergeable | Exact-head Actions runs not returned | BLOCKED — dedicated OCI credentials and protected playback E2E missing |
| #969 | OPEN / DRAFT; not mergeable | Exact-head Actions runs not returned | BLOCKED — exact-head CI, hosted Testing replay and authenticated role E2E missing |
| #970 | OPEN; not mergeable; stacked on prerequisite branch | Exact-head Actions runs not returned | BLOCKED — prerequisite stack, exact-head CI, authenticated submission, mail and payment E2E |
| #966 | OPEN / DRAFT; not mergeable | Exact-head Actions runs not returned | BLOCKED — exact-head CI, Testing migration replay, payment, Finance and authenticated E2E |

**Confirmed Production Promote READY: 0 new PRs.** Six PRs have exact-head CI + PostgreSQL PASS but remain open and lack required authenticated Testing evidence. Four PRs remain blocked on exact-head CI and/or prerequisite / E2E work. No new feature is confirmed deployed to Live Production by this check.

### Final simple status

- Existing Live Production baseline: previously recorded; not freshly re-certified here.
- New PRs confirmed deployed and verified in Live App: 0.
- New PRs confirmed Production Promote READY: 0.
- Production release decision: HOLD / NO-GO.

Do not merge all PRs together. Review and verify each PR independently, merge only after its required gates pass, then deploy and verify the intended feature in the Live App. Preserve existing Loop TVOD behaviour.


## 11. Official Ownership Verification status — Production-only records

**PRODUCTION HOLD / NO-GO.** This is the current official ownership-verification status as confirmed by the user on 2026-12-09.

Important environment distinction:
- The referenced ownership records / data exist in **Production**.
- Those records are **not present in Testing**. Do not assume Production ownership data is replicated in Testing, and do not use Testing absence as evidence that Production records are absent.
- Testing remains read-only for this verification; no Testing records were created or changed.
- No Production deployment, migration, approval, or data change was performed.

| Item | Official status | Notes |
|---|---|---|
| Empty-evidence and rejected-review handling | IMPLEMENTED | Implementation status only; does not certify any title's ownership |
| Jananam | NOT VERIFIED | Owner-organisation mismatch; evidence missing |
| Pranayam | NOT VERIFIED | Owner-organisation mismatch; evidence missing |
| Malayalakkara | NOT VERIFIED | Third-party rights evidence and independent review pending |

Ownership completion requires all of the following:
1. Actual documentary evidence.
2. Matching ownership records.
3. Verified identity.
4. Independent Legal approval.
5. Audit trail.

Until every requirement is proven for the relevant title:
- No title may be marked VERIFIED.
- Loop publication must not treat ownership as cleared.
- Production promotion must not treat ownership as cleared.

The Production-only data distinction is a user-confirmed environment fact in this register; it is not a claim that the underlying records have been freshly re-read or independently reconciled in this update.


---

## 11. Release-gate recheck — 2026-12-09 (latest connected-source verification)

This section supersedes any earlier exact-head CI status above where the same PR is listed. Checks were re-fetched from GitHub and Testing Supabase on 2026-12-09. Production was not modified.

### 11.1 Current exact-head GitHub status

| PR | Current exact HEAD | CI gate | workflow-postgres | Supabase migration replay | PR state |
|---|---|---|---|---|---|
| #1126 | ffff b60a14b83098f077247f9124c63e1d4059d4 (remove space when comparing SHA: ffffb60a14b83098f077247f9124c63e1d4059d4) | PASS | PASS | PASS | OPEN / DRAFT |
| #1123 | 341ce9cffa039e4e7b76ab242f61d41e9fdbd29a | PASS | PASS | PASS | OPEN / DRAFT |
| #1120 | 8d6cb8f204ffb38555c063bdebee7add996cc7f7 | PASS | PASS | PASS | OPEN / DRAFT |
| #1105 | 1169663d10b27852b6831b025c6731da2086e3fa | PASS | PASS | PASS | OPEN |
| #1098 | 38a86dcc109ca70df0959d2e3a7ed7b11cb5d1c1 | PASS | PASS | PASS | OPEN / DRAFT |
| #1121 | 37d82f09e298cff85ec832955d187d936f7304ae | PASS | PASS | PASS | OPEN / DRAFT |
| #968 | ac4577469ef2589ffb1455da378d5f233ecbddc4 | PASS | PASS | PASS | OPEN / DRAFT |
| #1096 | d3a306d93e277e1af9bb0051215992f1f6c3782c | NO RUN RETURNED | NOT VERIFIED | NOT VERIFIED | OPEN |
| #969 | 49f46adc9fd9ce0bb0352571ffe8912f9e609170 | NO RUN RETURNED | NOT VERIFIED | NOT VERIFIED | OPEN / DRAFT |
| #970 | 86f2159c864b5a818abdbddfc5a9e931dec64039 | NO RUN RETURNED | NOT VERIFIED | NOT VERIFIED | OPEN |
| #966 | cada1dab5a0a4eb3af0fdf8ca80f665b31d4a697 | NO RUN RETURNED | NOT VERIFIED | NOT VERIFIED | OPEN / DRAFT |

For PR #1126, the CI workflow run contains successful jobs `gate`, `workflow-postgres`, and `supabase-migration-replay`; Scope A PostgreSQL Onboarding Verification also passed. This updates the previous status where the latter two jobs were still running. The PR remains OPEN / DRAFT and is not merged or deployed.

For #1123, #1120, #1105, #1098, #1121 and #968, the exact-head CI workflow job list was also inspected: `gate`, `workflow-postgres`, and `supabase-migration-replay` all completed successfully; Scope A PostgreSQL verification succeeded. This is ENGINEERING PASS only. No PR was merged.

For #1096, #969, #970 and #966, the pull_request event query returned no workflow runs for the exact current head. These remain NOT VERIFIED; no older-head PASS is carried forward.

### 11.2 PR #1126 authenticated cross-account E2E — BLOCKED

Testing project `jbymleftneggcgutlcqu` is ACTIVE_HEALTHY (ap-south-1, PostgreSQL 17.11). Read-only table inspection and SELECT queries returned:

- `bridge_profiles`: 4 profiles total — one independent Creator, one Buyer, one Studio owner, and one Super Admin; no separate Legal Reviewer or QC Reviewer profile.
- `bridge_organizations`: 2 active Studio organizations.
- `bridge_organization_memberships`: 1 active owner membership and 1 removed owner membership.
- Only one active Studio owner identity is represented. The second organization’s owner membership is removed.
- Creator / Studio two-by-two authenticated account matrix cannot be formed from the current verified Testing identities.
- No authenticated user session credentials or bearer tokens were available through the connected read-only database/GitHub tools. No real authenticated API calls were fabricated or simulated.

PR #1126 changed code includes Creator/Studio title desk pagination, query scoping, timeout handling, and ownership reconciliation/verification tests. The PostgreSQL test workflow is not a substitute for real authenticated E2E using separate sessions.

Required to clear: a second verified Creator identity and a second Studio organization with an active verified owner; then exercise the actual authenticated endpoints with distinct sessions and verify cross-account isolation, active membership access, removed-membership denial, pagination boundary, timeout/retry behaviour, and no data leakage. Until then: BLOCKED / NOT TESTING VERIFIED.

### 11.3 Ownership / Legal independent review — BLOCKED

Read-only Testing evidence:

- `bridge_legal_evidence_documents`: 0 rows.
- `bridge_legal_review_events`: 0 rows.
- `bridge_verified_title_owners`: 0 rows.
- Three target title records exist, but each has `record_classification = TEST`.
- Jananam (title ID `cb8c141dc72d727a53a4f35d8851e100`): legal case PENDING / FIRST_PARTY_OWNERSHIP_DECLARATION; no reviewer or review timestamp.
- Pranayam 1947 (title ID `f15e0a5385aaf8365f6ad730de747da0`): legal case PENDING / FIRST_PARTY_OWNERSHIP_DECLARATION; no reviewer or review timestamp.
- Malayalakkara Residency (title ID `858f0ec5a11bc9acd2e9c20266541a3a`): ACTION_REQUIRED / THIRD_PARTY_RIGHTS_EVIDENCE_REQUIRED; no reviewer or review timestamp.
- The Testing profile set contains no independent Legal Reviewer identity. The Studio-owner identity is conflicted for its own Studio's titles and cannot self-review them.

No evidence document was present for an independent reviewer to inspect. No Legal decision was created or inferred. Ownership remains NOT VERIFIED for all three titles. The TEST classification also blocks interpreting these Testing records as Production title evidence.

### 11.4 OCI Primary / Recovery — NOT VERIFIED

Testing read-only evidence:

- `bridge_dit_storage_objects`: 0 rows.
- `bridge_dit_copy_verifications`: 0 rows.
- No Primary / Recovery object rows or copy-verification evidence were returned.
- No connected OCI object-inspection action is available in this execution context; no claim of a live OCI HEAD/GET, byte-size, content-type or SHA-256 verification is made.

Required: actual authenticated OCI object verification for every expected Primary and Recovery object, with namespace, bucket, object key, size, content type and SHA-256 where expected digest exists, recorded separately. No mocked response may substitute.

### 11.5 Payment / Finance — BLOCKED / NOT VERIFIED

Testing read-only evidence:

- `bridge_payments`: 0 rows.
- PR #968 exact-head CI, PostgreSQL workflow and migration replay PASS, but no authenticated Finance role E2E evidence was supplied by the Testing records.
- No Razorpay Test Mode order → payment → signature/webhook → entitlement / non-entitlement verification was performed in this pass. No live charge or refund was attempted.

Required: dedicated Razorpay Test Mode E2E using non-production test credentials; verify server-derived amount/currency, signature, webhook idempotency, payment purpose, entitlement separation, Finance-only reads, and audit records.

### 11.6 Hostinger mail / notification — BLOCKED

Connected Hostinger account inspection found four configured inbound webhooks; all four are PAUSED. The main StreamVista CRM Incoming Mail webhook points to the Production website but is paused. The dedicated PR #966 Preview webhook is also paused. This is not a successful delivery test.

Testing `bridge_notification_outbox`: 0 rows.

No test email was sent in this pass. Required: isolated Testing/Preview recipient and webhook; prove outbox enqueue, dispatch, provider acceptance, inbound event authentication, persistence, retry/idempotency, and failure handling. Do not unpause Production webhooks as a substitute for Preview E2E.

### 11.7 QC / Delivery / Finance statements — NOT VERIFIED

Testing read-only counts:

- `bridge_qc_cases`: 0 rows.
- `bridge_delivery_jobs`: 0 rows.
- `bridge_channel_statements`: 0 rows.

No live QC review, delivery receipt/sign-off, or Finance statement import/reconciliation can be certified from empty Testing records. Historical Jananam QC PASS does not establish current Testing or Production QC evidence.

### 11.8 Current release decision

| Gate | State | Evidence / blocker |
|---|---|---|
| Exact-head CI / PostgreSQL / migration replay | PASS for #1126, #1123, #1120, #1105, #1098, #1121, #968 | All three CI jobs and Scope A PostgreSQL passed at listed heads |
| Exact-head CI for #1096, #969, #970, #966 | NOT VERIFIED | No pull_request workflow run returned for current exact head |
| PR #1126 authenticated cross-account E2E | BLOCKED | Only one active Studio owner; second verified Creator / Studio identities and real sessions unavailable |
| Independent Legal ownership review | BLOCKED | 0 legal evidence docs, 0 review events, 0 verified owners; no independent Legal Reviewer |
| OCI Primary / Recovery live object checks | NOT VERIFIED | 0 Testing DIT object/copy records; no OCI inspection action |
| Razorpay Test Mode E2E | NOT VERIFIED | 0 Testing payment records; no test order/webhook evidence |
| Hostinger mail E2E | BLOCKED | All four inbound webhooks paused; Testing outbox 0 |
| QC / Delivery / Statements | NOT VERIFIED | Testing counts all 0 |
| Production smoke tests for new changes | NOT RUN | No new PR merged/deployed |
| New PRs Production Promote READY | 0 | Required Testing and operational gates remain open |
| New PRs Production deployed & verified | 0 | No merge/deployment performed |

**Production remains HOLD / NO-GO.** No PR was merged and no Production deployment, database write, migration, role change, payment, email send, webhook activation, or OCI mutation was performed. Existing deployment authorization is retained; the release is waiting on verifiable gates, not another approval prompt.
