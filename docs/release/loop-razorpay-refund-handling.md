# Crayons Loop Razorpay refund handling

## Scope

This change handles Razorpay refund webhooks for Loop TVOD orders and sends a customer notification through the existing Hostinger SMTP transport. It does not initiate a refund, alter Razorpay dashboard settings, or deploy to Production.

## Runtime configuration (set separately before any deployment)

Supabase Edge Function secrets:

- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `LOOP_REFUND_MAIL_ENDPOINT=https://www.crayonspictures.in/api/loop-refund-notification`
- `LOOP_REFUND_MAIL_SECRET`

Vercel server-side environment:

- `LOOP_REFUND_MAIL_SECRET` (same high-entropy secret as the Supabase function)
- `HOSTINGER_SMTP_HOST` or `SMTP_HOST`
- `HOSTINGER_SMTP_USER` or `SMTP_USER`
- `HOSTINGER_SMTP_PASS` or `SMTP_PASS`
- `SMTP_PORT` (Hostinger SMTP port supported by the Vercel server runtime)
- `MAIL_FROM=abijithasokan@crayonspictures.com`

Do not put any SMTP or Razorpay secret in client-side variables. Do not commit secret values. The Edge Function calls the Vercel server endpoint over HTTPS; the endpoint validates the shared Bearer secret with constant-time comparison and dispatches through the existing Hostinger SMTP sender.

## Processing rules

- Only a fully reconciled `refund.processed` can change a Loop order or entitlement.
- `refund.created`, `refund.failed`, partial `refund.processed`, and full `refund.processed` queue distinct customer notices; requested/failed/partial notices do not revoke access.
- The handler verifies the signed Razorpay webhook, fetches the payment and refund list from Razorpay, and correlates the payment's order ID to exactly one persisted Loop TVOD order.
- A partial refund is audited and a customer notice is queued but does not revoke the rental. The rental is revoked only when the cumulative processed refund amount equals the original payment amount.
- The existing `loop_refund_captured_rental` RPC handles captured refunds and refund-before-capture tombstones. Retries skip an already-recorded refunded event, so a failed later order/mail step does not re-enter the tombstone RPC.
- Customer notification is sent only to the customer's confirmed Supabase Auth email. The sender is the Hostinger mailbox `abijithasokan@crayonspictures.com`; the founder mailbox is not used as the recipient.
- Mail is written to the durable `bridge_notification_outbox` first. If the dispatch endpoint or shared secret is not configured, the refund remains recorded and the notification stays pending for later dispatch.
- SMTP delivery is not exactly-once: the dispatch endpoint claims only `pending` rows and never automatically reclaims `sending` or retries legacy `failed` rows. Any SMTP error or failure to persist the post-send `sent` state leaves the row in `sending` for manual reconciliation against Hostinger delivery logs before an operator changes its state. This intentionally favors avoiding duplicate customer emails over automatic retry; do not reset a `sending` row without checking provider evidence.

## Required verification before Production

- Deno-specific lint, typecheck, and tests for duplicate capture/refund, refund-before-capture, repeated partial refunds, full refund, invalid signature, wrong payment/order linkage, amount/currency mismatch, and retry after RPC/order/mail failure.
- Preview Razorpay test-mode webhook delivery and Hostinger SMTP delivery to a designated test mailbox.
- Verify entitlement status and order status after each test, including no entitlement grant after refund-before-capture.
- Confirm Bridge payment refunds are not routed through Loop TVOD fulfillment.
- Production deployment, secret configuration, live refunds, and database changes require separate explicit approvals.
