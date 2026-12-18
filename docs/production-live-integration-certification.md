# Production Live Integration & Certification

## Objective

Deliver Crayons Bridge as one integrated, real-time application across backend services, database, UI/UX, storage, Buyer operations, Crayons Loop delivery, and Finance. The database and authorized server-side domain services remain the source of truth; every role-specific screen must reflect the same current state without stale or contradictory status labels.

## Non-negotiable architecture

1. **Single source of truth:** persisted PostgreSQL records and domain services are authoritative. UI-local state is never treated as approval, ownership, licence, payment, delivery, or publication evidence.
2. **Realtime consistency:** use authenticated, tenant-scoped realtime subscriptions only where appropriate; after every mutation, return the committed server state and reconcile/invalidate affected queries. Handle reconnect, duplicate/out-of-order events, stale versions, and subscription failure with a visible refresh/retry state.
3. **Server-side enforcement:** every read and write is checked server-side for verified identity, active role, organization/title scope, and explicit permission. Hiding a UI control is not authorization.
4. **Auditability:** consequential transitions are transactional, append-only audited, attributable, timestamped, and idempotent. Display actor, time, reason, and evidence version where applicable.
5. **Separate state machines:** owner submission, technical QC, independent Legal evidence review, Rights Grant, owner licence acceptance, Buyer listing/licensing, delivery certification, Loop publication, playback entitlement, payment capture, refund, and settlement are distinct states and approvals.
6. **Fail closed:** missing, conflicting, expired, revoked, stale, or unverifiable evidence produces BLOCKED / PENDING / NOT VERIFIED, never implicit approval.
7. **No cross-title inheritance:** language, rights, agreement, commercial terms, evidence, and decisions are title-specific.
8. **Production safety:** no destructive schema/data operation, rights/QC/Legal decision, payment/refund, buyer entitlement, delivery, publication, or playback authorization is inferred from this project approval. Each remains gated by its actual business evidence and explicit workflow authorization.

## Integrated product scope

### Creator and Studio
- Consolidated navigation and one clear finished-film submission journey.
- Separate Story / Concept product and submission lifecycle.
- Server-generated SUBMITTED timestamp and unique receipt after a committed submission.
- Reversible Draft archive/restore with confirmation and dependency checks.
- Correct title metadata, poster previews, asset status, activity, statements, and error/retry states.
- Clear distinction between submission receipt and QC / Legal / Rights / Licensing / publication approval.

### Super Admin and independent review
- Founder Operations Centre covering intake, title operations, asset verification, QC, independent Legal review, Rights & Agreements, Licensing, Sublicensing, Buyer operations, delivery, Loop publication, Finance, security, and audit.
- Super Admin can orchestrate and view operations but cannot impersonate or overwrite independent QC / Legal findings.
- Evidence snapshots bind reviewer decisions to the exact title, document, asset version, agreement version, and relevant scope.

### Buyer and commercial workflow
- Verified Buyer onboarding and role-isolated catalogue.
- Only explicitly approved Buyer listings are discoverable.
- Enquiry, quotation, negotiation, Deal Room, executed licence, entitlement, delivery, buyer acceptance, invoicing, and settlement are separate steps.
- Enquiry or quotation acceptance does not grant access or create an executed licence.

### Crayons Loop and media delivery
- Crayons Bridge remains the publication authority; Loop consumes only authorized Bridge publication records.
- Certified package registry with immutable versions, registered HLS resources, checksum/size/ETag verification, OCI Primary and Recovery read-back, and protected resource resolution.
- Recheck title-specific QC, Legal, Rights, licence, publication window, entitlement, and payment gates at delivery/playback boundaries.
- No CMS-only or catalogue-only publication.

### Finance and integrations
- Razorpay Test Mode capture/refund verification before any Production payment workflow change.
- Idempotent webhook processing, immutable transaction evidence, ledger reconciliation, and explicit distinction between captured payments and settlements.
- Hostinger SMTP/OTP and inbound webhook verification in isolated Testing before enabling Production delivery.

## Realtime UX contract

- Each screen identifies its persisted status and last-updated timestamp.
- Realtime updates are scoped to the signed-in user's authorized records and organization.
- A mutation is shown as successful only after the server confirms commit.
- Concurrent edits use version checks or equivalent conflict handling; stale updates are rejected and the latest server state is reloaded.
- Realtime disconnects are visible; the UI falls back to safe refresh/polling where supported and never presents stale data as live.
- Role-specific dashboards derive counts from the same authoritative queries and clearly label unavailable/unverified data.
- Sensitive documents and storage credentials are never exposed through realtime payloads.

## Production blocker register to close

- Preview branch-scoped Testing database connection and authenticated E2E.
- Exact-head CI, isolated migration replay, Production-schema compatibility review.
- Founder TOTP/AAL2, independent security review, cross-role and cross-tenant isolation.
- Independent QC and Legal reviewer assignment and evidence-bound decisions.
- OCI Primary/Recovery HLS package upload, read-back, and protected playback.
- Buyer Marketplace and final delivery end-to-end.
- Razorpay Test Mode, ledger/refund/settlement reconciliation.
- Hostinger SMTP/OTP and webhook delivery.
- Production runtime errors, legacy-domain authentication error, and Leaked Password Protection review.
- Rollback plan, archived certification evidence, exact release commit, and post-release smoke tests.

## Release gates

1. Implement in isolated feature branches and Preview; do not bind Preview to Production credentials.
2. Pass exact-head build, typecheck, lint, tests, secret scan, PostgreSQL tests, and isolated migration replay.
3. Pass authenticated role/tenant E2E and independent security review.
4. Verify real Testing OCI Primary/Recovery media delivery and protected playback.
5. Verify Buyer, Finance, SMTP, webhook, and end-to-end operational workflows using controlled test fixtures.
6. Review Production schema compatibility and backups/rollback before any Production migration.
7. Promote only reviewed, merged code after Preview certification. Apply only reviewed additive/compatible Production changes with a verified rollback plan.
8. Keep each real title's QC, Legal, Rights, owner acceptance, Buyer licence, delivery, and Loop publication decisions separately evidence-gated. Do not alter existing title decisions as part of generic platform rollout.

## Acceptance evidence

For every module record: exact commit, migration set and replay result, CI result, Preview URL/build, authenticated role tested, positive and negative authorization cases, database/RLS evidence, runtime logs, realtime consistency/reconnect test, audit event evidence, and unresolved blockers. Use PASS / FAIL / BLOCKED / NOT VERIFIED. No module is certified from CI alone.

## Current release posture

Production remains HOLD / NOT CERTIFIED until all applicable release gates above are evidenced. This document is an implementation contract, not a claim that the product has already been changed or certified.


## Application-wide title workflow Realtime implementation — 2026-12-18

### Implemented on the isolated feature branch

- Added `bridge_title_realtime_state`, an opaque invalidation projection containing only title ID, monotonically increasing version and update timestamp.
- Added RLS so an authenticated session can observe an event only when the existing title-read / verified-claim / operational-access helpers authorize that title.
- Added triggers for title-scoped metadata, assets, QC, Legal, rights evidence, licensing, owner acceptance, title controls, production operations, delivery, destination package and Bridge-to-Loop publication records.
- Added only the safe projection table to `supabase_realtime`; source tables containing evidence, asset keys, rights terms, legal notes, payments or finance data are not added to Realtime.
- Moved Realtime subscription into the Bridge application root so title changes can invalidate active title-scoped query caches across Creator, Studio, Title Workspace, Admin, CMS, Operations and Loop Gateway surfaces.
- On connect/reconnect, reloads persisted server state; displays a visible connecting/offline/error state instead of implying live synchronization.

### Verification still required

- Exact-head CI, SQL migration replay and PostgreSQL trigger tests.
- Apply the migration only to isolated Testing after CI/replay review, then verify event delivery using separate authenticated sessions and unauthorized negative tests.
- Add separate, properly scoped event sources for non-title domains: account/profile/organization/invites, website CMS, service requests, Finance/payment/settlement, and recipient-scoped notifications.
- Complete Loop public catalogue and viewer entitlement/playback refresh integration without publishing private Bridge tables or exposing entitlement data.
- Complete reconnect, missed-event, duplicate/out-of-order, role-isolation and cross-module E2E tests.

This is an initial shared title-workflow integration slice, not a claim that every Bridge and Loop module is already connected. No Production database, rights, legal/QC decision, publication, payment, entitlement, environment or deployment was changed.
