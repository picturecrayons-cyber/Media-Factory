# Crayons Bridge Production Services — Release Readiness Workstream

## Purpose

Close the four outstanding Production Services release blockers from PR #1564 without weakening Bridge governance, creating duplicate infrastructure, using Production as a test environment, or incurring additional cost.

Base: `feat/bridge-production-services-marketplace-candid` at `70ba6913e3754461efc9aa38349ef042dfe1e63d`.

This document is a work plan and acceptance contract. It is **not** evidence that the work below is implemented, tested, independently reviewed, or Production-approved.

## Non-negotiable boundaries

- Bridge remains the single source of truth for provider approval, customer access, prices, payments, entitlements, Storage Cloud plans, quota, billing, and audit.
- Super Admin retains platform-wide authority. Studio Owners/Admins and reseller partners are limited to explicit organisation-scoped grants.
- Reuse `bridge_payments`, `bridge_webhook_events`, `bridge_financial_ledger`, existing Razorpay signature/webhook helpers, refund handling, OCI object-storage helpers, and existing audit facilities where technically compatible.
- Do not create a second payment gateway, general ledger, webhook processor, or OCI storage layer.
- Equipment rental is not a title licence. Do not fabricate or attach a film `title_id` to make rental checkout fit the title-linked service-order schema.
- Do not activate a price, tax, storage capacity, retention SLA, reseller commission, or payment schedule unless explicitly configured and approved by Super Admin.
- No Production migration, live Razorpay transaction, real booking, customer data test, paid Supabase branch, or recurring compute charge.
- Preserve all existing assets, agreements, bookings, and audit history. No hard deletes.

## 1. Equipment rental payment lifecycle

### Required implementation
- Add a booking-specific payment purpose and an explicit, immutable link from a rental booking to its Bridge payment record. Keep the booking independent of film-title and title-entitlement tables.
- Server-calculate each selected equipment line from its configured daily rate and rental-day count. Reject non-daily or unconfigured rental rates until a separately approved pricing rule exists.
- Persist immutable line items, currency, applicable configured tax snapshot (or a clear tax-configuration-required result), total equipment rent, 25% advance, and remaining 75%.
- Create the Razorpay order only for the server-calculated advance. Verify payment amount, currency, order/payment relationship, provider signature and captured status on the server.
- Only a verified successful capture may atomically transition payment state and lock the requested equipment dates. Pending, failed, forged, mismatched, or duplicate callbacks must not reserve dates.
- Preserve separate booking, payment, and fulfilment states. Add idempotent refund processing and reconciliation against provider payment/refund identifiers using the existing Bridge financial ledger and webhook event processor.
- Record the remaining balance and the seventh-day-after-work-start settlement checkpoint. Do not auto-charge or invent a tax/rate.
- Keep Bata outside the rental invoice. DIT and Storage Cloud remain separately quoted services.

### Acceptance tests
- Server totals cannot be changed by browser-supplied amounts.
- A ₹100,000 equipment-rent quote yields a ₹25,000 advance and ₹75,000 balance (test fixture only).
- Unconfigured rates/tax fail closed with actionable configuration status.
- Pending/failed/mismatched payments do not lock dates.
- Valid capture locks dates exactly once; duplicate webhook and verify calls are idempotent.
- Overlapping concurrent booking attempts cannot both reserve the same capacity.
- Full and partial refunds update booking payment state, Bridge ledger and reconciliation exactly once.
- The seventh-day checkpoint derives from the booking work-start date and does not include Bata.

## 2. Bridge-controlled Storage Cloud commercial control plane

### Required implementation
- Add a Super Admin-managed plan catalogue with versioned, effective-dated price, capacity, retention and recovery entitlements. New plans remain inactive until explicitly activated.
- Add customer and organisation subscriptions/entitlements, allocation records, usage metering, billing periods, invoice linkage, and immutable audit events.
- Enforce quota server-side before upload, multipart completion, copy, restore, and allocation changes. Never trust client-reported usage or plan limits.
- Meter actual object bytes and operations using verified Bridge/OCI metadata. Keep OCI credentials, bucket names, private keys and internal policies server-only.
- Add partner reseller attribution and commission records. Super Admin controls reseller eligibility, plan availability, discounts, commission rules and settlement. Partners cannot change plan pricing, quota, retention, billing, customer ownership, or OCI infrastructure.
- Enforce customer/org isolation and explicit owner/admin permissions. A reseller must not gain storage content access merely by referring a customer.
- Preserve legal/commercial holds and existing retention/recovery controls. No destructive cleanup is part of this release.

### Acceptance tests
- Inactive plans cannot be purchased or allocated.
- Only Super Admin can create, version, activate, suspend or price plans and commissions.
- Owner/Admin can view and manage only their own organisation's subscription within granted permissions.
- Reseller can see only permitted attribution/commission status, never customer content or infrastructure controls.
- Upload/restore/allocation beyond quota is denied server-side.
- Metering is idempotent and reconciles to verified object metadata.
- Billing periods, invoices, renewals, suspension and cancellation preserve audit history.
- Retention, legal hold, recovery and Primary/Recovery verification remain enforced.

## 3. Authenticated role and organisation E2E

Use distinct non-Production identities and isolated, zero-cost test resources only:
- Independent Creator
- Studio Owner
- Studio Admin with owner-granted permissions
- Buyer
- CANDID Studio Owner/provider
- CANDID Equipment Manager/Staff as a separate scoped identity
- Crayons Bridge Super Admin

Verify sign-in, email verification, session handling, allowed actions, denied actions, own-record reads, cross-organisation isolation, provider approval gates, inventory, booking, payment, refund, Storage Cloud subscription/quota, reseller attribution, and audit history.

Do not create or impersonate real user identities without owner-authorised identity evidence. CANDID CAMERAS branding does not itself establish a Studio account, membership, or Provider Approved status.

## 4. Independent security review

A reviewer independent of the implementation must inspect:
- Authentication, session and server-function boundaries.
- RBAC, organisation ownership and privilege escalation.
- RLS, service-role use and database grants.
- Payment order creation, signature verification, webhook replay/idempotency, refunds and reconciliation.
- Booking race conditions, reservation locks and payment/booking state transitions.
- Storage quota bypass, object-key authorization, signed URL scope, tenant isolation, reseller privilege boundaries, retention and recovery.
- Audit immutability, secrets exposure, logs, error handling and data minimisation.

Track every finding as PASS, FAIL, BLOCKED or NOT VERIFIED. Fix all Critical/High findings and retest. The reviewer must provide a written, commit-specific conclusion. An internal self-check is not an independent review.

## 5. Final exact-head release gate

On the final reviewed commit:
- CI, typecheck, lint, unit/integration tests: PASS.
- Workflow PostgreSQL and Supabase migration replay: PASS.
- RLS/security and cross-organisation negative tests: PASS.
- Authenticated Creator/Studio/Buyer/CANDID E2E: PASS.
- Rental payment capture, webhook, refund and reconciliation tests: PASS.
- Storage Cloud plan/quota/metering/billing/reseller tests: PASS.
- Independent security review: PASS, with no unresolved Critical/High findings.
- Preview deployment: READY and manually checked.
- No Production migration or deployment until a separate release decision after all evidence is reviewed.

## Current known state at workstream start

- PR #1564 is Draft/Open/Unmerged.
- The existing Production Services booking flow does not yet link bookings to a booking-specific payment lifecycle.
- The existing Bridge commercial payment engine is title-linked; it must not be repurposed by inventing a title association.
- Existing OCI object storage and asset lifecycle features are not a Storage Cloud subscription, quota, metering, billing, or reseller control plane.
- Authenticated Creator/Studio/Buyer/CANDID E2E and independent security review remain NOT VERIFIED.
- No live payment, real booking, Storage Cloud allocation, or Production data test has been performed.

## Release status

**NOT RELEASE READY. Production remains HOLD / READ-ONLY / NO-GO.**

Each section must be updated only with implementation links and exact commit-specific test/review evidence. A checklist marked complete without evidence does not close a release gate.
