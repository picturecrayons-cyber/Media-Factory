# StreamVista Pay — Bridge integration contract

## Status
Implementation work in this branch is draft-only. This document does not authorize production deployment, payment activation, database migration, secret changes, or merging.

## Purpose
Use a consistent StreamVista-branded checkout presentation for Crayons Bridge while retaining the existing Bridge-owned payment order creation, authorization, verification, capture reconciliation, webhook, entitlement, audit, and receipt paths.

## Boundary
- Bridge remains responsible for its buyer, title, package, service, and story-submission authorization.
- Existing Bridge payment server functions and signed Razorpay webhook remain authoritative.
- The browser must never receive Razorpay secret or webhook credentials.
- A captured payment must be verified against the persisted Bridge order, buyer, amount, currency and product metadata before entitlement is granted.
- Razorpay must remain identified wherever provider attribution or merchant disclosures are required.
- Do not forward checkout secrets or browser-side payment credentials to another product.
- Do not unify or weaken Bridge and Loop entitlement rules.

## UI requirements
- Customer-facing header: StreamVista Pay.
- Product context: Crayons Bridge and the specific product/purpose.
- Display server-authoritative amount and INR currency.
- Clearly show payment pending, success, failure, and retry states.
- Show that payment processing is provided by Razorpay in the disclosure text.
- Keep responsive layout and accessible focus/keyboard behavior.

## Non-goals
- No shared cross-product payment API in this phase.
- No new merchant account or payment provider.
- No Production deploy, migration, secrets edit, or live payment.
- No change to licensing, legal clearance, or title publication gates.

## Acceptance
- Existing Bridge checkout flows use the StreamVista Pay presentation.
- Existing server order creation and payment verification stay unchanged.
- Signed webhook and duplicate-event idempotency tests pass.
- Receipt mail/outbox and Billing evidence are verified independently.
- Exact-head CI, security scan, preview visual QA and payment test-mode E2E pass before merge review.
