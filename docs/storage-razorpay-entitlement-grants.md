# Razorpay-backed customer storage entitlement

**Status:** Draft backend integration. No storage plan, customer checkout, or entitlement is activated in Production.

## Payment path

1. A verified Creator or Studio owner requests checkout for an active, account-type-matched storage plan.
2. The plan must have a recorded economics verification timestamp, positive contribution margin, and server-side minimum-margin and stress-case flags. Otherwise checkout fails closed.
3. Bridge creates a storage-specific purchase order and a Razorpay order, then records a `bridge_payments` row with purpose `workspace_storage`.
4. The existing Razorpay webhook verifies its signature and routes captured payments through Bridge's captured-payment grant path.
5. The storage grant handler fetches the payment from Razorpay and independently checks captured status, Razorpay order ID, exact amount, currency, Bridge payment purpose/provider, payer identity and purchase-order mapping.
6. Capacity is granted once using a payment-derived idempotency key. Studio grants additionally re-check that the payer is an active Studio owner.
7. Monthly and yearly capacity has a fixed end date. Automatic renewal is not implemented; customers must renew manually after expiry.

## Separation

- The storage purchase order has its own table because the legacy service-order path is title-bound and requires a title ID. Storage checkout must not fabricate a film/title association.
- The generic Bridge payment record is reused with a dedicated `workspace_storage` purpose.
- No payment or storage entitlement changes title rights, QC, Legal, licensing or Loop publication.

## Activation blockers

- No storage plan rows, sample prices, or active entitlements are seeded.
- The plan economics gate is present, but actual OCI lifecycle cost, retrieval/egress stress tests and minimum contribution-margin approval still need a verified Finance process.
- Refund/partial-refund and chargeback entitlement state transitions are not included in this draft. Do not expose customer checkout until those policies and tests are implemented.
- Customer invoice/receipt, usage dashboard, overage, archive restore billing, cancellation and expiry cleanup remain separate work.
- The storage upload API remains gated until provider-enforced transfer-size abuse protection is independently verified.

## Verification and deployment

- Schema migration is classified as a post-snapshot candidate and is replayed only on the disposable local Supabase stack.
- CI must pass on the exact PR head, including build, typecheck, lint, tests, secret scan and migration replay.
- No hosted Testing or Production migration is run by this change.
- Production remains **HOLD / READ-ONLY / NO-GO**. No merge, deployment, checkout activation, customer charge, capacity grant or Loop publication is authorized by this draft.
