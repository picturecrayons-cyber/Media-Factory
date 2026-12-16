import { timingSafeEqual } from "node:crypto";

export type HostingerIncomingMailRecord = {
  eventName: "message.received";
  providerMessageId: string | null;
  mailbox: string;
  sender: string;
  subject: string;
  threadId: string | null;
  preview: string | null;
  messageReceivedAt: string | null;
};

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function firstString(source: UnknownRecord, keys: string[]): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function normalizeSender(value: string): string {
  const sender = value.trim();
  const address = sender.match(/<([^<>]+)>/)?.[1]?.trim() ?? sender;
  if (
    sender.length > 320 ||
    !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)
  ) {
    throw new Error("Invalid sender");
  }
  return sender;
}

export function isValidHostingerBearer(
  authorizationHeader: string | null,
  expectedSecret: string,
): boolean {
  if (!expectedSecret.trim()) return false;
  const match = authorizationHeader?.match(/^Bearer\s+(.+)$/i);
  const supplied = match?.[1]?.trim();
  if (!supplied) return false;

  const suppliedBytes = Buffer.from(supplied, "utf8");
  const expectedBytes = Buffer.from(expectedSecret.trim(), "utf8");
  return suppliedBytes.length === expectedBytes.length &&
    timingSafeEqual(suppliedBytes, expectedBytes);
}

export function parseHostingerIncomingPayload(
  value: unknown,
  expectedMailbox: string,
): HostingerIncomingMailRecord {
  const payload = asRecord(value);
  if (!payload) throw new Error("Unsupported Hostinger event");
  const data = asRecord(payload.data);
  const eventName = firstString(payload, ["event"]) ?? (data ? firstString(data, ["event"]) : null);
  if (eventName !== "message.received") throw new Error("Unsupported Hostinger event");

  const message = asRecord(payload.message) ?? (data ? asRecord(data.message) : null);
  if (!message) throw new Error("Missing message metadata");

  const mailboxSource = payload.mailbox ?? data?.mailbox;
  const mailboxValue = typeof mailboxSource === "string"
    ? mailboxSource
    : asRecord(mailboxSource)?.address;
  if (typeof mailboxValue !== "string" || !expectedMailbox.trim()) {
    throw new Error("Missing mailbox");
  }

  const mailbox = mailboxValue.trim().toLowerCase();
  if (mailbox !== expectedMailbox.trim().toLowerCase()) {
    throw new Error("Unexpected mailbox");
  }

  const rawSender = firstString(message, ["from", "sender"]);
  if (!rawSender) throw new Error("Missing sender");
  const sender = normalizeSender(rawSender);

  const providerMessageId = firstString(message, ["message_id", "messageId", "id"]) ??
    (data ? firstString(data, ["message_id", "messageId", "id"]) : null) ??
    firstString(payload, ["message_id", "messageId", "id"]);
  const subject = (firstString(message, ["subject"]) ?? "").slice(0, 998);
  const threadId = firstString(message, ["thread_id", "threadId"]);
  const rawPreview = firstString(message, [
    "preview",
    "snippet",
    "truncated_message",
    "message",
    "text",
    "body",
  ]);

  const rawTimestamp = firstString(message, [
    "timestamp",
    "received_at",
    "receivedAt",
    "date",
  ]) ?? (data ? firstString(data, ["timestamp", "received_at", "receivedAt"]) : null) ??
    firstString(payload, ["timestamp", "received_at", "receivedAt"]);
  const timestamp = rawTimestamp ? new Date(rawTimestamp) : null;
  const messageReceivedAt = timestamp && Number.isFinite(timestamp.getTime())
    ? timestamp.toISOString()
    : null;

  return {
    eventName: "message.received",
    providerMessageId: providerMessageId ? providerMessageId.slice(0, 256) : null,
    mailbox,
    sender,
    subject,
    threadId: threadId ? threadId.slice(0, 256) : null,
    preview: rawPreview ? rawPreview.slice(0, 1500) : null,
    messageReceivedAt,
  };
}


export function toBridgeBusinessEnquiry(message: HostingerIncomingMailRecord) {
  const match = message.sender.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  const email = (match?.[2] ?? message.sender).trim().toLowerCase();
  const displayName = (match?.[1] ?? "").replace(/^["']|["']$/g, "").trim();
  const candidateName = displayName || email.split("@")[0] || "Email contact";
  const contactName = (candidateName.length >= 2 ? candidateName : "Email contact").slice(0, 120);
  const leadMessage = [
    `Subject: ${message.subject || "(no subject)"}`,
    message.preview
      ? `Preview: ${message.preview}`
      : "No preview is available; open the original message in Hostinger.",
    message.threadId ? `Hostinger thread: ${message.threadId}` : "",
  ].filter(Boolean).join("\n").slice(0, 3000);

  return {
    category: "OTHER" as const,
    enquiryType: "OTHER" as const,
    contactName,
    email,
    companyName: null,
    phone: null,
    country: "Unknown",
    message: leadMessage,
    source: "hostinger_inbound_email",
    status: "NEW" as const,
  };
}

/**
 * Read a request body without buffering beyond maxBytes. Returns null when
 * the stream exceeds the cap and cancels the upstream reader immediately.
 */
export async function readLimitedRequestBody(
  request: Request,
  maxBytes: number,
): Promise<string | null> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new Error("maxBytes must be a positive safe integer");
  }

  const reader = request.body?.getReader();
  if (!reader) return "";

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel("Request body exceeds configured limit");
        return null;
      }

      chunks.push(Buffer.from(value));
    }

    return Buffer.concat(chunks, totalBytes).toString("utf8");
  } finally {
    reader.releaseLock();
  }
}
