# Crayons Bridge Hybrid Business Model — Implementation Baseline

Date: 2026-11-29

## Commercial direction approved

- Finished Film submission: ₹0.
- Finished Film licensing: negotiated per-deal commission.
- Story / Concept basic submission: free.
- Concept Development: optional ₹999 paid service.
- Payment provider: reuse existing Razorpay infrastructure only after source and routing verification.

## Release boundary

Production remains HOLD. This branch is isolated from the Production branch and is based on the verified Production source commit:

`75248747e950906b6b8ad485caa708e868298cbb`

No Production database write, migration, Razorpay configuration change, live payment, secret change, or deployment is authorized by this document.

## Read-only findings at the baseline

1. The repository contains the existing service workflow in `src/lib/bridge/service-revenue.ts`: quote creation, quote acceptance, service order creation, Razorpay order creation, payment capture, invoice, financial-ledger entries, settlement lines, refunds, and chargeback handling.
2. The service-payment capture routine requires `bridge_payments.purpose = 'service_order'`, checks the captured amount/currency/payment identity, then advances the service order and quote, creates an invoice, and writes idempotent ledger entries.
3. The Vercel application webhook route `src/routes/api/razorpay/webhook.ts` calls `ingestRazorpayWebhook` from `src/lib/bridge/payments.ts`, not the service-revenue processor. The title-payment processor only grants title entitlements for `title_license`; service-order capture is not routed through the dedicated service capture routine from this route.
4. The canonical Bridge Supabase project reports the `razorpay-webhook` Edge Function ACTIVE at version 16. Its deployed source exactly matches `supabase/functions/razorpay-webhook/index.ts` at the baseline SHA.
5. That Edge Function marks non-`title_license` Bridge payments as captured, but does not invoke the service-order fulfilment path that updates `bridge_service_orders`, invoices, and the financial ledger. Therefore it is not equivalent to the repository's service capture routine.
6. The current repository search did not find a dedicated Concept Development catalogue entry. The existing catalogue is primarily operational preparation, QC, mastering, packaging, localization, delivery, and infrastructure services. A specific ₹999 product, scope, deliverables, and fulfilment definition remain unverified.
7. The Story / Concept submission migration located by repository search is under `supabase/migrations_archive_unreconciled_20261116/`, and its comment describes Story / Concept as a paid network submission. That historical artifact must not be treated as the approved current commercial rule. The active migration history and current application behavior require separate reconciliation before changing the flow.

## Blocking decisions / evidence

- Razorpay dashboard webhook endpoint configuration and active event subscriptions have not been inspected. The read-only Razorpay connector does not expose configuration writes and the endpoint configuration must not be changed during this phase.
- It is not yet proven whether Razorpay currently delivers events to the Vercel route, the Supabase Edge Function, or both.
- The exact ₹999 Concept Development deliverables, exclusions, turnaround target, acceptance criteria, cancellation/refund policy, and fulfilment owner are not yet approved.
- The licensing commission basis, allowable deductions, and creator settlement cadence remain unspecified.
- The “one free Finished Film” rule (per account vs per submission) remains unspecified.

## Implementation plan

### Track A — webhook reconciliation (blocking payment work)
- Confirm actual Razorpay webhook endpoint destinations and event subscriptions through read-only account evidence.
- Trace Vercel route and Supabase Edge Function call paths and event-id/idempotency behavior.
- Select one canonical payment-event processor for Bridge, with explicit purpose routing.
- Preserve title-license behavior; route `service_order` payments only through the existing service capture/refund/chargeback routines.
- Ensure duplicate events cannot double-create invoices, fulfilment transitions, or ledger entries.
- Add tests for invalid signatures, amount/currency mismatch, unknown purpose, duplicate events, retries, refund, and chargeback.
- Do not deploy or alter live endpoint configuration in this phase.

### Track B — free intake and curation
- Confirm the active schema and UI behavior for `finished_film` and `story_concept`.
- Make basic Story / Concept submission free without coupling it to paid development.
- Keep Admin curation as a separate workflow from payment and fulfilment.
- Preserve rights, legal, QC, and publication gates.

### Track C — optional Concept Development service
- Add a dedicated, clearly named service catalogue product only after scope and fulfilment are approved.
- Reuse the existing quote/order/payment/ledger architecture; do not create a second payment or ledger system.
- Keep the ₹999 price server-enforced and versioned, with explicit tax treatment and no browser-supplied amount.
- Keep payment state separate from service fulfilment and Story / Concept curation state.
- Make all payment and ledger processing idempotent.

## Required verification before Preview

- Exact branch commit and diff review.
- Unit/integration tests for all commercial and webhook cases.
- Isolated Testing database only; no Production fallback.
- Razorpay test mode only, with explicit test approval and no live transaction.
- Evidence for payment capture, duplicate webhook, invalid signature, failed payment, refund, ledger persistence, and fulfilment state.
- Production remains HOLD until a separate explicit approval after exact-SHA Preview evidence.


## Implementation progress — feature branch

Branch: `feat/bridge-hybrid-business-model-20261129`

Changes committed after the documentation baseline:

1. Added `src/lib/bridge/hybrid-business-model.ts` with the approved ₹0 Finished Film intake, ₹0 basic Story / Concept intake, ₹999 Concept Development amount (stored as 99,900 paise), and negotiated-per-deal Finished Film licensing term.
2. Updated the Story / Concept form to state that basic submission is free and optional Concept Development is separate and not required for submission.
3. Updated the Creator submission chooser to label both basic submission paths as ₹0.
4. Added a pure payment-purpose router and tests. The Vercel application webhook now routes `service_order` captures through the existing `captureServicePayment` routine, passing the webhook event ID for ledger idempotency. Other purposes retain the existing capture handler.
5. Updated the Story / Concept missing-schema error so it no longer instructs operators to apply the unreconciled archived migration directly.

## Current implementation status

- Source changes: committed to the isolated feature branch.
- Unit tests: added, but not yet executed in this environment.
- Typecheck, lint, full test suite: NOT TESTED.
- Supabase Edge Function: unchanged. Its active deployed version still has the previously observed non-title capture behavior. Because the Razorpay dashboard endpoint destination(s) and subscribed event types are not verified, the canonical live webhook destination remains BLOCKED.
- Concept Development: ₹999 is recorded as an approved commercial amount, but no service catalogue/rate/order option has been enabled. Scope, deliverables, turnaround, acceptance, refund/cancellation terms, fulfilment owner, tax treatment and active migration reconciliation remain BLOCKED. No payment can be initiated for this service from this change.
- Licensing commission calculation, deductions and settlement cadence: BLOCKED pending approved rules.
- Free Finished Film allowance (per account vs per submission): BLOCKED pending clarification.

No database migration was added or applied. No Razorpay settings, credentials, live payments, Production data, Production deployment, or main-branch changes were made.
