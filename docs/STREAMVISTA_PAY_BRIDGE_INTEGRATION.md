# StreamVista Pay — Bridge integration contract

Status: draft-only implementation. Does not authorize production deployment, payment activation, database migration, secret changes, or merging.

## Design
Apply a consistent StreamVista-branded presentation to Bridge payment entry points while keeping existing Bridge server-side payment APIs authoritative. The visual component is intentionally separate from order creation, payment verification, entitlement grants, webhooks, and receipt delivery.

## Required security boundary
- Bridge controls user authentication, buyer/title/package/service/story-submission authorization.
- Continue using existing Bridge server functions for order creation and verification.
- A browser callback must never independently grant a license, credit, or service.
- Verify captured payment against the persisted order, buyer, amount, currency and product metadata server-side.
- Keep Razorpay attribution in required merchant/provider disclosures.
- Never expose Razorpay secret or webhook credentials to browsers.
- Do not change Bridge licensing/legal/publication gates.

## UI
- StreamVista Pay header.
- Crayons Bridge product label, product name, authoritative amount and INR currency.
- Responsive, keyboard accessible states for open, pending, success, failure and retry.
- Razorpay processing disclosure.
- The shared panel is a presentation component only.

## Production gates
Exact-head CI, security scan, preview visual QA, receipt/outbox verification and test-mode E2E are required before merge review. No live payments, production secrets, DB migrations, deployment, or Production activation in this branch.
