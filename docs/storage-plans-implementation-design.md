# Bridge Storage Plans — implementation design

**Status:** Design only. No tariff, customer checkout, capacity grant, or Production activation is approved by this document.
**Tracking issue:** #1644
**Architecture rule:** Bridge is the commercial authority. A paid storage plan does not grant title rights, QC/Legal approval, licence approval, or Loop publication.

## 1. Scope boundary

Build customer-owned workspace storage as a distinct product from title-ingest assets.

- Customer storage belongs to a verified Creator or Studio account/workspace.
- Existing `bridge_assets` title-ingest records remain governed by title ownership, title RBAC, ingest workflow and current OCI object paths.
- Do not count or bill existing title-ingest assets as customer plan usage unless a separately approved migration explicitly classifies them.
- Buyer and Investor accounts are not eligible for Creator/Studio storage entitlements.
- Studio usage must be attributed to the Studio organization; Creator usage to the Creator user. Never permit cross-account reads or quota consumption.

## 2. Existing reusable infrastructure

- OCI Object Storage signed upload and verified object-size confirmation.
- Verified actor/session and Creator/Studio authorization patterns.
- Finance-controlled service rates and cost/margin snapshots.
- Quote → order → Razorpay payment → verified capture/webhook → invoice and financial ledger.
- Actual service cost records, refunds and chargeback tracking.

These are building blocks only. They do not currently prove a storage plan SKU, capacity grant, aggregate usage meter, overage or renewal lifecycle.

## 3. Proposed data model (subject to migration review)

Use dedicated tables; do not overload title `bridge_assets` or title licensing entitlements.

### `bridge_storage_plans`
- Stable plan code, display name, account type (CREATOR/STUDIO), included bytes, billing period, currency, configured price, status, version and effective dates.
- Finance-only cost inputs and margin policy remain server-side; public APIs expose only approved customer-facing fields.
- Proposed price points remain disabled/unapproved until Founder tariff approval.

### `bridge_storage_entitlements`
- Owner type and owner ID, plan/version, included bytes, purchased/allocated bytes, status, starts/ends/expiry, source service order/payment, idempotency key and audit timestamps.
- Unique/idempotent grant tied to one verified paid order.
- State transitions cover pending payment, active, renewal due, expired, suspended, cancelled and refunded/revoked, with explicit policy for existing stored bytes.

### `bridge_storage_objects`
- Object ID, owner scope, OCI bucket/key, verified byte size, content type, checksum, lifecycle tier, object state, source upload, created/verified/deleted timestamps.
- Preserve audit/history; soft-delete or tombstone only after retention and legal-hold checks. Never hard-delete as a quota enforcement shortcut.

### `bridge_storage_usage_events` / usage snapshots
- Append-only reserve, upload-verified, release, tier-transition, restore/retrieval and adjustment events.
- Idempotency key, owner scope, object ID, byte delta, event time and evidence.
- Reconciliation job compares the ledger/snapshot with verified object inventory; discrepancies block new allocation when safety cannot be established.

### `bridge_storage_upload_reservations`
- Owner scope, requested bytes, expiry, state, upload session and idempotency key.
- Reserve quota before issuing OCI write authorization; prevent concurrent uploads from oversubscribing capacity.
- Finalize only from server-verified OCI object size; release reservation on abort/expiry/failure.

## 4. Server-side enforcement

1. Resolve authenticated verified Creator/Studio actor and canonical owner scope server-side; never trust a client-supplied owner ID or account type.
2. Confirm active entitlement and plan status.
3. Calculate available bytes from active allocation minus verified usage and live reservations.
4. Reserve requested bytes atomically before issuing upload authorization.
5. Verify OCI object size and checksum; finalize actual usage atomically.
6. If actual size exceeds reservation or entitlement, quarantine the object and block access until resolved; never silently grant extra capacity.
7. Enforce the same authorization in server handlers and database/RLS boundaries. Client UI is not a security boundary.
8. Handle race conditions with row locks/serializable or equivalent atomic conditional updates and idempotency keys.
9. Keep workspace object keys isolated by canonical owner scope. No path supplied by the client may escape that scope.
10. Usage reconciliation, restore/retrieval metering and lifecycle transitions must be auditable.

## 5. Commerce lifecycle

- Reuse the existing Bridge quote/order/payment/invoice/webhook/ledger path.
- A captured payment is necessary but not sufficient: validate order purpose, exact amount/currency, customer ownership, SKU/version, payment identity and idempotency before granting bytes.
- Payment webhook retries must not duplicate grants.
- Refund, chargeback, cancellation and expiry must create explicit entitlement state changes and preserve existing objects/audit records.
- No automatic renewal promise until recurring billing capability, mandate/consent, retry/dunning, cancellation and webhook lifecycle are independently verified.
- Until then, use an explicit manual renewal quote/order and disclose expiry consequences before checkout.

## 6. Cost and margin activation gate

Fully loaded plan economics must include, by tier and usage profile:
- OCI storage capacity and minimum retention;
- read/write/list requests and retrieval/restore;
- network/egress and any delivery/CDN cost;
- backup, replication, recovery and security/monitoring;
- compute, database and metering/reconciliation;
- payment processing, refunds/chargebacks and applicable tax;
- support, operations, contingency and shared-cost allocation.

Model included capacity fully consumed, high retrieval/egress, archive restore, overage, churn and downside cases. Report gross and contribution margin in rupees and percentages, plus break-even. Finance-configured server-side minimum margin floor blocks activation if any required stress case breaches it. Never expose internal OCI costs or margins publicly. Disclose all customer charges before checkout.

## 7. Customer journey

Selling/Pricing → Storage Plans → Creator/Studio plan comparison → explicit quote and full charge disclosure → payment → verified receipt → idempotent capacity grant → usage dashboard → manual renewal order (until auto-renewal is proven).

Show capacity, used, reserved, available, lifecycle tier, renewal/expiry date and overage/restore charges. Do not display checkout or active price cards while plan, economics, payment and capacity gates are unverified.

## 8. Required tests and release gates

- Creator cannot read, upload into, consume quota from, or administer another Creator's storage.
- Studio members can access only their active authorized Studio scope; cross-Studio isolation is tested.
- Buyer/Investor and unverified users cannot create or use Creator/Studio storage entitlements.
- Concurrent upload reservations cannot exceed remaining capacity.
- OCI verification determines final billable bytes; forged client byte sizes are rejected.
- Failed, expired, aborted, duplicate and replayed upload/payment events are idempotent.
- Payment amount/currency/order/account mismatch cannot grant capacity.
- Refund, chargeback, cancellation, expiry and renewal preserve assets and audit history.
- Archive minimum retention and restore/retrieval costs are tested.
- Migration replay, RLS/security review, workflow/Postgres tests and authenticated Creator/Studio E2E pass.
- Production remains HOLD / READ-ONLY / NO-GO until all existing Bridge release gates pass and separate Founder Production approval is recorded.

## 9. Explicit non-goals

- No modification of title rights, agreements, licensing, QC, Legal or Super Admin release controls.
- No Loop publication or playback entitlement.
- No automatic renewal until verified.
- No hard deletes.
- No activation of the previously discussed sample prices or add-on rates.
