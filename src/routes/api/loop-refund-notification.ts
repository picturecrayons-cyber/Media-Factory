import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "@/lib/bridge/env";
import { sendTransactionalEmail } from "@/lib/bridge/mail.server";
import { isValidHostingerBearer } from "@/lib/bridge/hostinger-incoming";

type OutboxMessage = {
  id: string;
  recipient_email: string;
  subject: string;
  text_body: string;
  html_body: string | null;
  attempts: number;
};

export const Route = createFileRoute("/api/loop-refund-notification")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = bridgeEnv.loopRefundMailSecret();
        const authorization = request.headers.get("authorization") ?? "";
        if (!secret) return Response.json({ error: "Refund mail dispatch is not configured" }, { status: 503 });
        if (!isValidHostingerBearer(authorization, secret)) return Response.json({ error: "Unauthorized" }, { status: 401 });

        let body: { eventKey?: unknown };
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: "Invalid JSON" }, { status: 400 });
        }
        const eventKey = typeof body.eventKey === "string" ? body.eventKey : "";
        if (!/^loop-refund:rfnd_[A-Za-z0-9]+(?::(?:requested|failed|partial))?$/.test(eventKey)) {
          return Response.json({ error: "Invalid refund notification key" }, { status: 400 });
        }

        const sql = await getSql();
        const claimed = await sql<OutboxMessage>`
          update bridge_notification_outbox
          set status = 'sending',
              attempts = attempts + 1,
              processing_started_at = now(),
              updated_at = now()
          where event_key = ${eventKey}
            and next_attempt_at <= now()
            and status = 'pending'
          returning id, recipient_email, subject, text_body, html_body, attempts
        `;
        const message = claimed[0];
        if (!message) {
          const existing = await sql<{ status: string }>`
            select status from bridge_notification_outbox where event_key = ${eventKey} limit 1
          `;
          if (existing[0]?.status === "sent") return Response.json({ ok: true, duplicate: true });
          return Response.json({ error: "Refund notification is not ready to send" }, { status: 409 });
        }

        // SMTP does not provide an idempotency key. Once delivery is attempted,
        // keep the row in 'sending' on any ambiguous outcome rather than retrying
        // automatically and risking a duplicate customer email.
        try {
          await sendTransactionalEmail({
            to: message.recipient_email,
            subject: message.subject,
            text: message.text_body,
            html: message.html_body ?? undefined,
            category: "loop_tvod_refund_notification",
          });
        } catch {
          console.error("[loop-refund-notification] SMTP outcome requires manual reconciliation");
          return Response.json({ error: "Refund notification outcome requires manual reconciliation" }, { status: 503 });
        }

        try {
          const markedSent = await sql`
            update bridge_notification_outbox
            set status = 'sent',
                sent_at = now(),
                last_error = null,
                processing_started_at = null,
                updated_at = now()
            where id = ${message.id}::uuid
            returning id
          `;
          if (!markedSent[0]) throw new Error("Outbox sent-state update did not confirm a row");
        } catch {
          // The SMTP provider may already have accepted the message. Leave the
          // claim untouched so a later request cannot send it a second time.
          console.error("[loop-refund-notification] SMTP sent; outbox finalization requires manual reconciliation");
          return Response.json({ error: "Refund notification finalization requires manual reconciliation" }, { status: 503 });
        }
        return Response.json({ ok: true, sent: true });
      },
    },
  },
});
