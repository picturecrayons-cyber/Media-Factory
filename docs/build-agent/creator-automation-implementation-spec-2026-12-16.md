# Crayons Bridge Creator Automation — Build Agent Implementation Specification

**Repository:** `picturecrayons-cyber/Media-Factory`  
**Canonical production branch:** `main`  
**Specification date:** 2026-12-16  
**Delivery mode:** Preview-only; documentation PR remains Draft  
**Implementation references:** PR #1197, PR #1233, PR #1253

## 1. Objective

Make the Creator workspace automatically present accurate, account-scoped workflow information and the next required creator action. Reuse existing Bridge server functions, lifecycle rules, asset APIs, route guards, and profile resolution. Do not build a second Creator dashboard or duplicate backend workflows.

This document is a build specification, not evidence that the implementation has been completed. The Build Agent must inspect current PR heads before changing code and must report exact commit SHAs and verification results.

## 2. Non-negotiable safety boundary

Crayons Bridge remains the publication authority. Crayons Loop is a downstream delivery surface and must never infer permission to publish from a CMS row, a Creator submission, a status label, or asset availability.

The app may automatically:
- Query and display authorized records.
- Derive descriptive counts from canonical status data.
- Resolve authorized poster metadata and show deterministic fallbacks.
- Resolve the display identity from the authenticated Bridge profile.
- Present status, QC/Legal/rights evidence progress, asset verification facts, next-action guidance, activity and verified statement data.
- Send notifications for recorded workflow events, subject to existing notification preferences and idempotency.

The app must never automatically approve or mutate:
- Ownership / chain-of-title verification.
- Legal approval or evidence acceptance.
- QC pass / approval.
- Rights acceptance, rights scope, territories, languages, windows or exclusivity.
- Licensing authorization, commercial terms or grants.
- Crayons Loop publication, publication revocation or playback certification.
- Creator payable balances, settlements or finance ledger entries.

These remain explicit actions by authorized human roles with existing RBAC, audit trail and independent-review controls. Creator-side submission or acknowledgement is not a reviewer decision.

**Forbidden scope for this build:** Production environment variables, Production DB, schema/migration, RLS/grants, existing film/title/rights/QC/Legal/finance records, publication state, payment state, Loop catalogue and production deployment. No approval or rights data may be changed for Malayalakkara Residency, Pranayam 1947, Jananam 1947 Pranayam Thudarunnu, or any other title.

## 3. Current repository facts and existing PR responsibilities

The specification was grounded against the canonical repository and PR metadata inspected on 2026-12-16.

### PR ownership / reconciliation

| PR | Existing responsibility | Required Build Agent treatment |
|---|---|---|
| #1197 | Dedicated Creator pages: Overview, My Titles, Add Title, Assets & Review, Activity, Statements. Shared page component and nested routes. | Treat as the structural route/layout proposal. Keep a single shared workspace implementation. |
| #1233 | Creator dashboard cleanup; finished-film CTA, status-count labels, Story & Concept separation and loading/error boundaries. | Treat as the dashboard behavior/UX proposal. Move its accepted changes into the shared page model rather than reintroducing a long single-page duplicate. |
| #1253 | Auth callback origin safety, branded confirmation email, callback/session/profile synchronization. | Treat as authentication/onboarding dependency. Creator identity must come from resolved Bridge actor/profile, not title ownership or browser metadata. Keep this PR independent unless a concrete conflict requires a narrowly scoped shared-file reconciliation. |

All three PRs were observed open and Draft at inspection time. Their heads must be re-fetched before implementation; do not assume these SHAs remain current.

Observed refs at specification time:
- #1197 head: `ff6342a2280f2ae35d677c1537dc2103b651b663`
- #1233 head: `0de90a4094c7822351d9ecc011ad4b41ef5cb541`
- #1253 head: `f1af469c67810d56a14fac1fd8fa82fdedc2c901`

The current `main` baseline still contains the single-page `src/routes/creator.tsx`; #1197's route files and shared workspace component are not present on `main` at this baseline. Do not report those route files as already shipped.

## 4. Canonical data and behavior contracts

### Title identity and authorization
- Reuse `listTitles()` from `src/lib/bridge/titles.ts`; do not query tables directly from the browser.
- Preserve `requireVerifiedActor`, the current permission checks and the server-side ownership / active Studio membership scoping already implemented by the title listing handler.
- Creator's query/cache key must include authenticated `actor.userId` and `actor.organizationId ?? null`; do not use a shared unscoped cache key.
- Every asset/activity/statement query must independently authorize title or user scope on the server. A client-supplied title ID is not authorization.
- On sign-out or account/org change, remove stale user-scoped query data.

### Profile identity
- Resolve `displayName`, email and organization from the authenticated Bridge actor returned by the existing session/profile resolver (see `src/lib/bridge/session.ts` and the existing `RequireBridge` actor).
- Never infer identity from a title owner, title credit, email local-part, cached display string or a browser-supplied user ID.
- Missing profile fields must render a neutral fallback and an account/profile action; do not silently substitute another person's name.

### Status and counts
The canonical status union in `src/lib/bridge/types.ts` is:
`DRAFT | UPLOADING | PREPARING | QC_REVIEW | RIGHTS_REVIEW | LICENSING_READY | LIVE_FOR_BUYERS | IN_NEGOTIATION | LICENSED | DELIVERED`.

Use `src/lib/bridge/lifecycle.ts` and the canonical `TitleStatus` type rather than redefining competing state machines in UI files. Counts are descriptive filters over the authorized `listTitles()` result (or a separately authorized aggregate endpoint if pagination later requires it). Keep category definitions explicit and tested:
- My titles: all authorized records returned by the canonical query.
- In progress: only the explicitly approved in-progress states; document whether QC_REVIEW / RIGHTS_REVIEW are included.
- Licensing ready: exactly LICENSING_READY; this label is not an approval action.
- Live / licensed: only the intended buyer-visible / licensed / delivered statuses; preserve the existing business definition and avoid implying Loop availability.
- Error/loading: suppress counts; never convert request failure to 0.

Do not infer an approval from status order alone. A title's lifecycle label is a projection; QC, Legal, rights, license and publication gates remain separately evidenced.

### Poster and assets
- Existing gallery code in `src/components/bridge/title-desk.tsx` calls `listTitleAssets({ data: { titleId } })` and renders `AssetPosterSlot`.
- Preserve the server-side access check in `src/lib/bridge/assets.ts` and the approved object-storage signer/preview flow. Do not expose object keys or long-lived public URLs.
- Resolve poster by authorized asset metadata and approved poster kind / latest valid version, not by guessing a storage path from a title ID.
- A missing poster, no poster asset, failed signer, expired URL or access denial must produce a stable accessible fallback; never leave “Loading poster…” indefinitely.
- Loading must be bounded by request completion/error and have a retry action. A failed poster request must not be mistaken for a missing asset. Do not render a stale poster across title/account changes.

### QC, Legal and rights progress
- Read only existing authorized review/evidence summaries. Reuse current server APIs for review state and evidence metadata; do not query private reviewer tables directly in the client.
- Present separate states for: creator submission, asset ingest/checksum, QC review, Legal evidence, rights review, licensing readiness, Bridge publication authorization, Loop delivery.
- Show missing evidence as a checklist with an informational “requested / received / under review / accepted / rejected / expired” state only where the source system provides that state.
- A creator can upload or resubmit evidence where permitted, but cannot set reviewer status to accepted/approved.
- Never synthesize “QC passed”, “Legal approved”, or “rights verified” from the title's lifecycle status.

### Per-title next action
Implement a pure, deterministic presentation helper (suggested path: `src/lib/bridge/creator-next-action.ts`) which takes only an authorized, read-only view model and returns:
`{ code, label, explanation, href, severity }`.
Potential codes include:
`COMPLETE_METADATA`, `UPLOAD_REQUIRED_ASSET`, `UPLOAD_IN_PROGRESS`, `WAIT_FOR_QC`, `QC_CHANGES_REQUESTED`, `PROVIDE_LEGAL_EVIDENCE`, `WAIT_FOR_LEGAL_REVIEW`, `PROVIDE_RIGHTS_EVIDENCE`, `WAIT_FOR_RIGHTS_REVIEW`, `LICENSING_REVIEW_PENDING`, `BRIDGE_PUBLICATION_PENDING`, `DELIVERY_PENDING`, `NO_CREATOR_ACTION`.
Rules:
1. Prefer the explicit outstanding action returned by the workflow/evidence APIs.
2. If no authoritative action exists, derive only safe creator-side actions from missing required metadata/assets.
3. If the next step belongs to QC, Legal, rights reviewer, licensing admin or publication authority, say “Waiting for …”; never offer a creator action that changes that gate.
4. Do not assume a rights scope or fabricate territory/language/window requirements.
5. Unknown or inconsistent source state yields “Contact Bridge support / status unavailable”, not a guessed action.
6. Helper is pure and unit-tested; it cannot call mutation APIs.

### Statements and finance
- Use the existing verified creator-payable ledger/reconciliation source only, behind existing finance/read authorization.
- Until that source is connected and verified, show “Not connected / not verified”; distinguish unavailable from verified zero.
- Never calculate creator earnings from title licensing fee, quoted deal value, buyer offer, expected share, or an unexecuted agreement.
- Creator must not gain finance permission as a side effect of dashboard visibility.

### Notifications
- Trigger only from persisted canonical workflow events, never from a client-side guess or page render.
- Use existing event/outbox/notification service where available; do not add a second notification transport.
- Require idempotency per event + recipient + notification channel; retry safely; respect user preferences and unsubscribe/quiet-hour policy where implemented.
- Notification is informational and cannot advance workflow state.
- No mass email or external notification to real creators in this build without a separate explicit operational approval and a Preview test sink.

## 5. Exact file-level implementation plan

Build Agent must inspect the live PR file patches and branch heads again before editing. File names below are canonical target locations / known PR paths; if the implementation has moved, update this map in the PR description with the exact new paths rather than creating duplicate files.

### A. Shared workspace and routes — PR #1197 primary
1. `src/components/bridge/creator-workspace.tsx`
   - Single shared page renderer for the six sections.
   - One authenticated actor resolution and one user/org-scoped title query.
   - No repeated title query per page; use stable shared query keys and explicit invalidation.
   - Header/profile identity must use actor data.
   - Use real route links (not hash links) for dedicated pages.
   - Each title card contains poster state, canonical status and next-action summary.
2. `src/routes/creator.tsx`
   - Keep route guard and render Overview.
   - Avoid re-embedding the former full dashboard and avoid duplicate create-title controls.
3. `src/routes/creator.titles.tsx`
   - My Titles listing; filters/search must operate only on authorized records.
4. `src/routes/creator.add-title.tsx`
   - Reuse `NewSubmissionPanel` / existing create flow.
   - Creation starts DRAFT; it must not create approvals or publish.
5. `src/routes/creator.assets.tsx`
   - Authorized title asset overview; link to existing secure title workspace.
6. `src/routes/creator.activity.tsx`
   - Use canonical title events/activity API; no invented activity from timestamps alone.
7. `src/routes/creator.statements.tsx`
   - Use verified creator finance source only; explicit disconnected/unverified state otherwise.
8. `src/routeTree.gen.ts` (generated)
   - Regenerate with the repository's build script. Never hand-edit generated route output.

### B. Title status, next action and assets
9. `src/lib/bridge/creator-next-action.ts` (new, suggested)
   - Pure status/evidence-to-action projection and exhaustive unit tests.
10. `src/lib/bridge/types.ts`
   - Add only typed read-model fields actually returned by existing APIs. Do not introduce new persistence states casually.
11. `src/lib/bridge/lifecycle.ts`
   - Keep as the single lifecycle source; only modify if there is a verified missing canonical mapping and add exhaustive tests.
12. `src/lib/bridge/titles.ts`
   - Preserve server-side scoping. Add a safe read-only projection only if client APIs cannot supply a required field; validate actor and permission server-side.
13. `src/components/bridge/title-desk.tsx`
   - Remove unbounded poster loading UX. Add stable fallback, accessible loading/error states, retry, and correct query invalidation. Keep `AssetPosterSlot` and signer contract.
14. `src/components/bridge/asset-preview-gallery.tsx` and `src/lib/bridge/assets.ts`
   - Inspect existing metadata signer and permission checks. Do not weaken authorization or expose raw object keys. Only extend response metadata if a required field is absent.
15. Relevant asset/title tests under `src/lib/bridge/*.test.ts` and `src/components/bridge/*.test.tsx` (use repository's actual test layout)
   - Unit and server authorization tests described below.

### C. Creator finance and identity
16. `src/lib/bridge/creator-statements.ts` (PR #1197 path if retained)
   - Treat as read-only adapter to a verified ledger. If there is no verified source, return a typed `not_configured` / `unverified` outcome; never fabricate amounts.
   - Do not create ledger rows or grant new finance permissions.
17. `src/lib/bridge/session.ts` (read-only unless defect proven)
   - Continue resolving the profile from authenticated Bridge identity. Do not add title-owner fallback.
18. `src/components/bridge/creator-workspace.tsx`
   - Display actor profile name consistently; use a neutral fallback if absent.
19. `src/lib/auth/client.ts`, `src/lib/bridge/origin.ts`, `src/routes/auth/callback.tsx` (PR #1253)
   - Keep approved-origin callback and post-session profile synchronization. Ensure dashboard query starts only after authenticated actor/profile resolution.
   - Do not weaken callback-origin allowlists or accept localhost for email confirmation callbacks.

### D. Activity / notifications
20. Reuse existing event and mail/notification modules found by repository search. Add no new queue/table/migration unless a separate reviewed design proves necessary.
21. Any notification adapter must be read-only with respect to title lifecycle and tested for duplicate event delivery. Default to no external send in Preview; use test sink/mocked provider.

### E. CI and documentation
22. `.github/workflows/ci.yml`
   - Existing checks include build, output validation, TypeScript, ESLint, unit tests, secret scan, workflow Postgres and isolated Supabase migration replay.
   - Add tests to existing test commands; do not bypass or weaken any gate.
   - No Production database connection or secrets in CI.
23. Add test files next to the relevant existing test modules. Use existing Vitest/test helpers and PostgreSQL workflow fixtures where needed.
24. Update this specification's verification table in the implementation PR with exact run IDs, head SHA, and test evidence.

## 6. Acceptance tests — merge-blocking

Every test below must run against a fixed fixture set and must be associated with the exact PR head SHA. Where the repo uses a different test naming convention, preserve the behavior and map the test to the equivalent file.

### A. Counts and lifecycle projection
- Fixture records: one for each canonical status (10 total) plus an additional title in each relevant category.
- Assert “My titles” equals the count of records returned by the authenticated server query, not global DB count.
- Assert each status is classified into exactly the intended count buckets; document exact bucket sets in the test.
- Assert `LICENSING_READY` displays as readiness for licensing review, not approved license or Loop publication.
- Assert a failed title query displays error/retry and does not display 0 as a successful count.
- Assert loading state does not flash zero metrics.
- Assert title status is read-only in Creator UI; no creator dashboard action directly advances a status.

### B. Account / organization isolation
- Creator A requests own title: allowed.
- Creator A requests Creator B title by direct URL, API call and asset ID: denied (404/403 according to established policy; no metadata leakage).
- Studio member without active membership requests organization title: denied.
- Active Studio member requests an authorized organization title: allowed only within the mapped organization.
- User switches account/session or signs out: old title/poster/activity/statement cache is not visible to next user.
- Tampered `titleId`, `organizationId`, user ID or query key cannot widen server scope.
- Creator role cannot call QC, Legal, rights, licensing, finance write or Loop publication mutations.

### C. Poster behavior
- Valid, authorized poster metadata: preview resolves using existing signer.
- No poster metadata: deterministic fallback; no infinite skeleton.
- Poster request rejects / signer fails / URL expires: error fallback and retry control appear.
- Poster API reports forbidden: do not display stale cached poster from another title/account.
- Slow response: loading indicator is accessible and replaced by result/error when request settles.
- Non-poster asset must not be selected as poster.
- Raw object key and private bucket URL never appear in rendered HTML, logs or client payload beyond currently approved safe response fields.

### D. Identity and authentication
- Display name equals authenticated Bridge actor profile name on all Creator pages.
- Missing display name produces neutral fallback; title owner, producer credit and email local-part are not used.
- Auth callback waits for session/profile sync before rendering Creator data.
- Unapproved callback origin and localhost callback are rejected/fall back to canonical policy.
- Failed profile resolution shows a recoverable error/onboarding path; it must not render another account's cached identity or title data.
- Signup email template uses the official logo asset and valid confirmation token URL; test only with non-production test inbox.

### E. Next-action helper
- Table-driven test for each canonical title status and each relevant evidence combination.
- Missing metadata produces metadata action only when editable by that Creator.
- Missing required asset produces upload action only when that asset is actually required by the authoritative workflow.
- QC pending / Legal pending / rights review pending show waiting states, never “approve now”.
- Reviewer-requested correction shows the exact creator-editable correction if source provides it.
- No source evidence means unknown/support state; do not infer approval.
- Helper is pure: no network, database or mutation import; unit tests prove same input produces same output.

### F. Review evidence boundaries
- Creator upload/attestation may add an evidence submission through the existing authorized endpoint but never changes reviewer decision state.
- Creator cannot mark QC passed, Legal approved, rights verified, licensing authorized, publication authorized or Loop published.
- A test attempts each prohibited mutation with Creator identity and expects denial + no row/state changes.
- An authorized reviewer action is outside this feature and must not be changed by this PR.

### G. Statements / finance
- No configured verified ledger: UI shows not connected / not verified.
- Verified ledger with zero payable balance: UI shows verified zero, not disconnected.
- Verified ledger with entries: only creator-payable, reconciled and authorized rows appear.
- Licensing fee, buyer offer or quoted contract value alone never produces creator earnings.
- Creator cannot access another creator's statement by changing IDs.
- Finance source failure does not show zero balance; it shows unavailable/error.

### H. Activity / notifications
- Activity is derived from persisted authorized events and sorted by event timestamp.
- No fabricated “approved” event from current title status.
- Duplicate event delivery does not duplicate notifications (idempotency).
- Notification does not mutate lifecycle or grant rights.
- Preview tests use a sink/mock; no real recipient is emailed.
- User preferences/opt-out are respected where the existing notification service supports them.

### I. Routes, accessibility and responsive behavior
- All six routes resolve: `/creator`, `/creator/titles`, `/creator/add-title`, `/creator/assets`, `/creator/activity`, `/creator/statements`.
- Direct navigation and refresh work; route tree generation succeeds.
- Navigation active state and browser back/forward work.
- One primary finished-film CTA; Story / Concept remains separate.
- All loading/error/empty states have meaningful accessible labels; retry actions are keyboard reachable.
- No horizontal overflow at 360px, 390px, 768px, 1280px and 1440px viewport widths.
- No duplicate page-level title query when one shared query can serve the workspace.

### J. Regression / security
- Build, generated route check, typecheck, ESLint, unit tests, secret scan all pass.
- Workflow Postgres tests pass.
- Isolated Supabase migration replay passes without Production credentials.
- Exact-head CI passes after final commit (no “passed on previous SHA” acceptance).
- Existing auth callback, RBAC, asset signer and title lifecycle tests remain passing.
- Independent review confirms no rights/QC/Legal/finance/publication gate was relaxed.

## 7. Definition of done

All items are mandatory:
1. One reconciled implementation across #1197 and #1233; no duplicate Creator workspace, no duplicate title-query/data logic.
2. #1253 auth changes remain compatible; callback/session/profile resolution tested end-to-end on Testing/Preview only.
3. Every acceptance group A–J passes at the final exact head.
4. Authenticated E2E performed for Creator and Studio roles, including negative cross-account tests.
5. Independent security review completed and documented.
6. Preview runtime verified with Testing DB only; no Production credentials are used.
7. PR remains Draft until the engineering and security evidence is complete.
8. No Production merge/deployment, rights approval, QC/Legal approval, finance write, licensing authorization or Loop publication is included in this scope.

## 8. Implementation sequence for the Build Agent

1. Re-fetch #1197, #1233, #1253 metadata, changed paths, patches, CI runs and head SHAs. Stop if any head moved; work from current refs.
2. Compare the three PRs and `main`; produce a conflict/ownership map for shared files. Keep #1197 as route foundation, #1233 as behavior/UX source, #1253 as auth boundary.
3. Inspect exact shared component and API code on each branch (not only main). Identify existing reusable data APIs for title events, asset evidence, QC/Legal summaries and finance.
4. Implement the minimal shared read model and pure next-action helper; do not add schema unless a separate migration review authorizes it.
5. Complete poster fallback/retry and actor-scoped query behavior.
6. Add acceptance tests A–J, especially negative server-side authorization and no-mutation assertions.
7. Run CI and authenticated Preview tests on Testing DB; document exact SHA/run IDs and any blocked checks.
8. Keep all PRs Draft/unmerged. Do not deploy Production.

## 9. Required Build Agent report format

The Build Agent must return:
- PR numbers and current head SHAs inspected.
- Conflict map and chosen canonical source file for each shared concern.
- Exact files added/changed, with reason per file.
- Tests added, commands executed, and pass/fail with run IDs.
- Authenticated Creator/Studio E2E evidence and negative authorization results.
- Any missing backend API or unavailable evidence; do not simulate it.
- Confirmation that no Production DB/config/deployment, film rights, QC/Legal decisions, licensing, finance or Loop publication changed.
- Explicit list of remaining blockers. No blanket “done” statement where any acceptance test is unverified.
