# Crayons Bridge Production Services Marketplace — CANDID CAMERAS

## Status
Implementation workstream: `feat/bridge-production-services-marketplace-candid`.
CANDID CAMERAS is the user-designated Official Studio Partner. That partnership designation does **not** itself activate Production Services marketplace inventory or provider permissions. The Bridge provider-approval record must be requested and approved by a verified Super Admin before listings or new bookings are enabled.
This document records scope and release boundaries. It does not enable Production access, bookings, payments, Storage Cloud allocation, or publication.

## Product boundary
- Public marketplace owner and brand: Crayons Bridge.
- Public destination: a distinct **Production Services** marketplace.
- The existing **Film Content Marketplace** remains separate. Do not mix navigation, search, listing types, booking flows, permissions, or data access.
- Equipment rental is a service booking, never a content licence, title entitlement, or Loop publication.
- CANDID may identify itself on its own approved listings; Crayons Bridge retains control of platform policy, provider approval, customer access and audit.

## Approved service scope
1. Camera, lenses, accessories, lighting, audio and production equipment rental.
2. On-set DIT: camera/card offload, raw-footage ingest, manifests, checksum verification, Primary/Recovery copy verification and handover.
3. Project-scoped raw-footage storage access and handover, using existing Bridge-controlled storage controls.
4. Service leads, rental booking requests, confirmations, cancellations, pickup/delivery, returns and issue reporting.

## Actors and permissions
- Studio Owner: manage its organisation's inventory, prices, staff grants and bookings, subject to provider approval.
- Studio Admin: only owner-granted inventory and booking management.
- Equipment Manager: manage permitted inventory availability and assigned bookings.
- DIT Operator: DIT operations only for explicitly assigned productions/projects.
- Staff: read/operate only within explicit grants.
- Creator, Studio, Buyer: browse approved public listings and create/read/manage only their own booking requests.
- Crayons Bridge Super Admin: review provider applications and oversee platform compliance; approval does not grant implicit raw-footage access.

## Mandatory authorization rules
- Server-side authorization and database RLS are required; UI hiding is not authorization.
- Every listing, booking, equipment item, DIT assignment and media object is scoped to its owning provider organisation and, where applicable, project.
- Provider operations require active Studio organisation membership and an approved provider status.
- Customers may only read their own bookings and authorised project media.
- No cross-Studio inventory or booking access.
- Project Owner approval is required for raw-footage access/download/share.
- No partner may delete source footage, change media ownership or administer Crayons Bridge storage infrastructure.
- Audit inventory changes, provider approval decisions, booking state transitions, DIT ingest, media access, handovers and returns.
- Prevent overlapping confirmed bookings for the same physical equipment/time window.
- Booking state, payment state and fulfilment state are separate. A booking request is not confirmed merely because a payment is initiated or captured.
- Preserve existing assets, agreements, bookings and audit history; no hard deletes.

## Implemented in PR #1564
- Separate Production Services customer route and Studio Dashboard desk.
- Provider inventory, equipment photo upload, availability and publish/unlist controls.
- Customer browse, own-booking history, booking request and eligible cancellation.
- Provider booking lifecycle, staff grants/assignments and project-scoped DIT assignment/revocation.
- Server-only additive schema, RLS deny policies, append-only booking events and overlap/capacity guard.
- Super Admin provider approval queue; new/existing providers are not auto-approved. Public browse and new bookings require APPROVED provider status.
- Exact-head automated checks previously passed on `f5f70de9f6ff2d67a1c59b6236999ac0c35ba655`; any new commit requires fresh exact-head checks.

## Existing Bridge commercial and storage components found during follow-up review

The repository already contains commercial foundations that must be reused rather than duplicated:

- `src/lib/bridge/service-revenue.ts` and the existing commercial migrations provide a title-linked service quote/order/invoice/payment flow, server-side configured rate cards and tax rates, financial ledger entries, refunds/chargebacks and settlement-rule snapshots.
- `src/lib/bridge/commercial-admin.ts` provides Finance-authorized rate, tax and settlement configuration. Existing rates/rules are inactive unless explicitly activated.
- The current quote entry point requires a `titleId` and derives work from title assets/destinations. The new equipment booking model is independent and has no service-order/payment linkage. Therefore the existing payment engine is not yet an equipment-rental checkout workflow; do not attach a booking to a title merely to reuse it.
- `bridge_assets` already has storage lifecycle metadata (tier, business state, policy, last access, retention, legal/commercial holds and restore state), and OCI object storage helpers exist. This is asset lifecycle infrastructure, not a customer Storage Cloud subscription product.
- The public `/media-storage` page is enquiry-only and explicitly does not promise a capacity, retention SLA or price. `bridge_paid_plans` records a Super Admin-marked offline user plan; it is not a Storage Cloud plan, quota or metering system.

Consequently, the remaining work is **integration and product completion**, not creation of a second general-purpose payment/ledger engine or a second OCI storage layer. The rental workflow still needs a separately scoped payment purpose/order linkage, immutable booking price/tax snapshot, webhook verification/idempotency, refund/reconciliation handling and independent booking/payment/fulfilment state transitions. Storage Cloud still needs customer/org plan entitlements, allocation/quota enforcement, metering, billing, retention/recovery entitlements and reseller attribution/commission. No rates, taxes, capacity or commission values are activated by this documentation update.

## Not yet implemented or not verified
- CANDID Bridge Studio account, organisation membership and provider application/approval are not verified. Do not create or grant access to a guessed identity.
- Authenticated Creator, Studio, Buyer and CANDID end-to-end tests are not verified.
- Cross-organisation denial and real booking concurrency/race tests are not verified on authenticated identities.
- Independent security review is not complete.
- Booking payment capture/refund and a distinct payment-state workflow are not implemented. Existing Bridge Razorpay title/story payment flows must not be repurposed by assuming a service booking is a title licence.
- Crayons Bridge Storage Cloud commercial control plane is not implemented here: customer plans, capacity allocation, usage metering, billing, retention entitlements, partner reseller commissions and customer ownership/access controls remain outstanding. Existing DIT OCI Primary/Recovery copy verification is not a Storage Cloud subscription or billing system.
- No live Razorpay transaction, real booking, Storage Cloud allocation or customer data test is authorised by this draft.

## Required completion sequence
1. Verify the real CANDID Studio account and organisation using owner-authorised identity evidence; then submit and review provider approval through the Bridge workflow.
2. Add service-booking payment lifecycle using an isolated service-order/payment purpose, server-calculated immutable price snapshots, verified Razorpay webhook/signature and idempotency, refunds/reconciliation and separate booking/payment/fulfilment states. Test only with a supported test environment; no live Razorpay call without separate approval.
3. Implement Storage Cloud as a Bridge-controlled commercial service: approved plan catalogue, server-side allocation/quota, metering, invoice/billing ledger, retention and recovery policy, owner/admin access, audit, and partner reseller attribution/commission. Do not expose OCI credentials or let a reseller administer storage.
4. Add authenticated role and cross-organisation E2E using non-Production test identities and an available zero-cost isolated test environment. Do not resume billable Supabase compute or use Production as a test environment.
5. Obtain independent security review and exact-head CI, migration replay, RLS/security, authenticated E2E and Preview evidence.

## Release gate
Production remains **HOLD / READ-ONLY / NO-GO** until every required gate passes on the exact reviewed commit and a separate release decision is made. No Production database migration, environment change, deployment, storage allocation, customer data, real booking or live payment is authorised by this implementation branch alone.

## Founder-approved equipment rental commercial policy (24 December 2026)

- Rental charges cover equipment rent only: each selected camera, lens, zoom lens and other equipment item is priced using its configured daily rental rate and the booked rental-day count. The server must calculate and persist an immutable line-by-line price snapshot; do not trust a browser-submitted total.
- Booking advance is fixed at **25% of the quoted equipment-rent total**. The booking dates may be locked only after the advance payment is verified as successfully received. A payment attempt or pending payment does not lock dates.
- The remaining **75% equipment-rent balance** is settled under the rental payment schedule. The agreed settlement checkpoint is the **7th day after the work start date**; implement the precise due-date calculation from the booking/work start date and make the amount due visible to the customer.
- This rental policy applies equally to Individual/Creator, Studio and Buyer customers.
- **Bata / worker allowances are excluded** from Crayons Bridge equipment-rental quotes, invoices and settlement. The customer and on-location workers handle those arrangements directly.
- DIT and Storage Cloud are separate Crayons Bridge services and must have their own service scope, quote and billing. Do not silently bundle them into equipment rent or treat them as Bata.
- Do not invent a default daily rate, tax rate, DIT price, Storage Cloud price or reseller commission. Use only an explicitly configured and approved rate; otherwise return a quote-configuration-required state.
- Refunds and cancellations must use the existing Bridge payment/refund infrastructure with booking-specific linkage and audit history. Do not create a duplicate payment/ledger engine or connect a rental booking to a film title merely to reuse the title-linked service-order flow.

This policy is approved product direction, **not evidence that payment integration is implemented**. Until the booking-specific payment lifecycle, webhook/idempotency, refund/reconciliation, and exact-head tests are complete, the marketplace must not claim that advance collection, date locking or 7th-day settlement is operational. Production remains HOLD / READ-ONLY / NO-GO.
