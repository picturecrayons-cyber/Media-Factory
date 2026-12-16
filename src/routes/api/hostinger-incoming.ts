import { createHash, randomUUID } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import {
  isValidHostingerBearer,
  parseHostingerIncomingPayload,
  readLimitedRequestBody,
  type HostingerIncomingMailRecord,
} from "@/lib/bridge/hostinger-incoming";
import { bridgeEnv } from "@/lib/bridge/env";

const MAX_WEBHOOK_BYTES = 64 * 1024;

function safePayloadShape(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { payloadType: value === null ? "null" : Array.isArray(value) ? "array" : typeof value };
  }
  const payload = value as Record<string, unknown>;
  const data = payload.data;
  const dataRecord = data !== null && typeof data === "object" && !Array.isArray(data)
    ? data as Record<string, unknown>
    : null;
  const message = payload.message;
  const mailbox = payload.mailbox;
  const dataMessage = dataRecord?.message;
  const dataMailbox = dataRecord?.mailbox;
  // Never echo arbitrary payload property names: an attacker can make a
  // sensitive value itself the key. Emit only known schema field names.
  const diagnosticKeyAllowlist = new Set([
    "data", "event", "id", "timestamp", "mailbox", "message",
    "from", "sender", "subject", "thread_id", "threadId",
    "preview", "snippet", "truncated_message", "text", "body",
    "received_at", "receivedAt", "date", "address",
    "delivery", "payload", "email", "mail", "message_id",
    "messageId", "mailbox_id", "mailboxId",
  ]);
  const safeKeys = (record: unknown): string[] => {
    if (record === null || typeof record !== "object" || Array.isArray(record)) return [];
    return Object.keys(record as Record<string, unknown>)
      .filter((key) => diagnosticKeyAllowlist.has(key))
      .sort();
  };
  const valueType = (input: unknown): string =>
    input === null ? "null" : Array.isArray(input) ? "array" : typeof input;
  return {
    topLevelKeys: safeKeys(payload),
    event: typeof payload.event === "string" ? payload.event : null,
    idType: valueType(payload.id),
    timestampType: valueType(payload.timestamp),
    dataType: valueType(data),
    dataKeys: safeKeys(data),
    dataMailboxType: valueType(dataMailbox),
    dataMailboxKeys: safeKeys(dataMailbox),
    dataMessageType: valueType(dataMessage),
    dataMessageKeys: safeKeys(dataMessage),
    mailboxType: valueType(mailbox),
    mailboxKeys: safeKeys(mailbox),
    messageType: valueType(message),
    messageKeys: safeKeys(message),
  };
}


function senderToContact(sender: string): { email: string; contactName: string } {
  const match = sender.match(/^\\s*(.*?)\\s*<([^<>]+)>\\s*$/);
  const email = (match?.[2] ?? sender).trim().toLowerCase();
  const displayName = (match?.[1] ?? "").replace(/^["']|["']$/g, "").trim();
  return {
    email,
    contactName: (displayName || email.split("@")[0] || "Email contact").slice(0, 120),
  };
}

export const Route = createFileRoute("/api/hostinger-incoming")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = bridgeEnv.hostingerIncomingWebhookSecret();
        if (!secret) {
          return Response.json({ error: "Incoming mail receiver is not configured" }, { status: 503 });
        }

        if (!isValidHostingerBearer(request.headers.get("authorization"), secret)) {
          return Response.json({ error: "Unauthorized" }, { status: 401 });
        }

        const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
        if (!contentType.includes("application/json")) {
          return Response.json({ error: "JSON required" }, { status: 415 });
        }

        const declaredLength = Number(request.headers.get("content-length") ?? "0");
        if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BYTES) {
          return Response.json({ error: "Payload too large" }, { status: 413 });
        }

        let raw: string | null;
        try {
          raw = await readLimitedRequestBody(request, MAX_WEBHOOK_BYTES);
        } catch {
          return Response.json({ error: "Could not read request body" }, { status: 400 });
        }
        if (raw === null) {
          return Response.json({ error: "Payload too large" }, { status: 413 });
        }

        let payload: unknown;
        try {
          payload = JSON.parse(raw);
        } catch {
          console.warn("[hostinger-incoming] rejected invalid JSON body");
          return Response.json({ error: "Invalid JSON" }, { status: 400 });
        }

        let message: HostingerIncomingMailRecord;
        try {
          const expectedMailbox = bridgeEnv.hostingerIncomingMailbox();
          message = parseHostingerIncomingPayload(payload, expectedMailbox);
        } catch (error) {
          // Log only the parser's fixed validation reason; never log message content,
          // sender addresses, mailbox values, bearer tokens, or the raw payload.
          const reason = error instanceof Error ? error.message : "Unknown payload validation error";
          if (reason === "Missing message metadata") {
            // Log only property names and JSON value types; never content.
            console.warn("[hostinger-incoming] missing message metadata; payload shape", {
              reason,
              shape: safePayloadShape(payload),
            });
          } else {
            console.warn("[hostinger-incoming] rejected Hostinger event payload", { reason });
          }
          return Response.json({ error: "Invalid incoming mail event" }, { status: 400 });
        }

        const payloadHash = createHash("sha256").update(raw, "utf8").digest("hex");

        try {
          // Import the database lazily: metadata-free Hostinger test pings are
          // acknowledged above and do not need a Postgres connection.
          const { getSql } = await import("@/lib/db");
          const sql = await getSql();
          const result = await sql.transaction(async (tx) => {
            const inserted = await tx<{ id: string }>`
              insert into private.bridge_inbound_mail_events (
                payload_sha256, provider_message_id, event_name, mailbox, sender, subject,
                thread_id, preview, message_received_at, processing_status
              ) values (
                ${payloadHash}, ${message.providerMessageId}, ${message.eventName}, ${message.mailbox}, ${message.sender},
                ${message.subject}, ${message.threadId}, ${message.preview},
                ${message.messageReceivedAt}::timestamptz, 'PENDING'
              )
              on conflict (payload_sha256) do nothing
              returning id
            `;

            if (!inserted[0]) return { ok: true, duplicate: true, enquiryId: null };

            const contact = senderToContact(message.sender);
            const enquiryId = randomUUID();
            const leadMessage = [
              `Subject: ${message.subject || "(no subject)"}`,
              message.preview
                ? `Preview: ${message.preview}`
                : "No preview is available; open the original message in Hostinger.",
              message.threadId ? `Hostinger thread: ${message.threadId}` : "",
            ].filter(Boolean).join("\n").slice(0, 3000);

            await tx`
              insert into public.bridge_business_enquiries (
                id, category, enquiry_type, contact_name, email, company_name,
                phone, country, message, source, status, submitter_user_id,
                created_at, updated_at
              ) values (
                ${enquiryId}, 'OTHER', 'OTHER', ${contact.contactName}, ${contact.email},
                null, null, 'Unknown', ${leadMessage}, 'hostinger_inbound_email',
                'NEW', null, now(), now()
              )
            `;

            await tx`
              update private.bridge_inbound_mail_events
              set enquiry_id = ${enquiryId},
                  processing_status = 'PROCESSED',
                  processed_at = now()
              where id = ${inserted[0].id}
            `;

            return { ok: true, duplicate: false, enquiryId };
          });

          return Response.json(result);
        } catch {
          console.error("[hostinger-incoming] CRM event transaction failed");
          return Response.json({ error: "Incoming event could not be stored" }, { status: 503 });
        }
      },
    },
  },
});
