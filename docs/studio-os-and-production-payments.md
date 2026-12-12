# Studio OS and Production Payments

## UX structure
The Studio landing page is a command home. It separates Main products (Studio Library, Production OS, DIT & Camera-to-Cloud, Distribution & Delivery) from Services (Studio account, finished-film submission and story/concept submission), followed by page-level work areas for titles, productions, DIT, members and payments.

Production features are labelled as pending integration rather than presented as live functionality.

## Production OS module plan
Reuse existing Studio production tables and server-side authorization. The Testing schema already includes production projects, title links, milestones, shoot days, schedule events, call sheets and crew assignments. Audit current server functions before creating any new tables.

Suggested page modules: Projects; Milestones; Schedule; Call Sheets; Crew & Resources; DIT; Deliveries; Finance. Every read/write must be scoped to the actor's active organisation membership and permission. Hiding a button is not authorization.

## Razorpay scope
Reuse `src/lib/bridge/service-revenue.ts` service quote/order/payment functions and `src/routes/api/razorpay/webhook.ts`. Do not use buyer title-licensing orders for Studio production invoices. Service payments remain a separate `service_order` purpose and must never change title QC, Legal, Rights or Loop publication states.

Required Test Mode proof: order creation; captured payment fetch; order/user/amount/currency matching; signature verification; webhook signature and deduplication; retries; failure/refund handling; idempotency; persisted payment and service-order consistency; role-isolation tests; no client secrets in logs or bundles.

## Release boundaries
Preview must use the dedicated Testing database and explicit staging target. Use Razorpay Test Mode only. No live transactions, Production environment changes, Production DB writes, migration application, rights approval, title status change, publication change, merge or Production deployment are included. Live collection requires exact-head CI, authenticated Preview, webhook E2E and payment persistence/settlement tests.
