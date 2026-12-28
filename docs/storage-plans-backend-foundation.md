# Customer workspace storage backend foundation

**Status:** Backend foundation only. This change is not a storage tariff approval or Production release.

## Separation and ownership

- Customer workspace objects use the dedicated `bridge_storage_*` tables.
- Film/title ingest remains in `bridge_assets`; DIT storage remains in its existing tables and workflows.
- Creator scope is the verified Bridge Creator profile ID.
- Studio scope is the active, server-resolved Studio organization ID.
- Buyer, Investor, internal staff and unverified accounts cannot request workspace upload reservations.

## Implemented in this change

- Plan catalogue and versioned entitlement schema, with no seeded plans or active entitlements.
- Server-only RLS and grants for plans, entitlements, reservations, objects and usage events.
- Atomic upload reservation against an active entitlement's allocated bytes, verified object usage and non-expired reservations.
- Idempotency serialization and rejection when a key is reused with different upload metadata.
- OCI upload signing only after quota reservation.
- Server-side OCI HEAD verification; browser-declared size is never used as final usage.
- Verified object records and append-only usage events.
- Quarantine when provider-verified bytes exceed the reservation or remaining quota. This is a post-upload safety check, not a provider-enforced transfer-size cap; a malicious oversized upload could still incur OCI cost before quarantine. Do not expose this upload endpoint to customers until transfer-size abuse is independently mitigated.
- Creator/Studio owner-scope checks and schema foreign keys.
- Schema/RLS test and local Supabase candidate replay verification.

## Not implemented / not enabled

- No sample prices or customer-visible plan cards.
- No payment-to-entitlement activation or grant function. The current backend intentionally fails closed without a separately created active entitlement.
- No customer dashboard, aggregate usage UI, overage purchase, archive restore billing, cancellation/refund entitlement policy, or scheduled reservation expiry cleanup.
- No recurring billing or automatic renewal.
- No production migration, production deployment, payment collection, existing asset migration, or Loop publication.

## Required next implementation

1. Reuse Bridge's existing quote/order/Razorpay capture/webhook/invoice/ledger path to grant one entitlement idempotently only after verified captured payment and exact order/customer/SKU/amount/currency checks.
2. Add refund/chargeback/expiry/cancellation state transitions without deleting stored objects or audit history.
3. Add usage dashboard and reconciliation, with safe reservation expiry cleanup.
4. Complete Creator/Studio authenticated E2E, cross-account denial, concurrency, replay, refund, expiry and OCI verification tests.
5. Complete fully loaded storage economics and stress-case margin floor before any price activation.

Production remains **HOLD / READ-ONLY / NO-GO** until all release gates pass and separate Founder Production approval is recorded.
