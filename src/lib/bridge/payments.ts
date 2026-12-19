import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "./env";
import { paymentVerifyBody, verifyRazorpaySignature } from "./razorpay-crypto";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle } from "./rbac";
import { loadTitle, recordTransition } from "./titles";
import { writeAudit } from "./audit";
import { assertBuyerPublishable } from "./buyer-visibility";
import { assertNotDevUser } from "./guards";


function requireRazorpayKeys() {
  const keyId = bridgeEnv.razorpayKeyId();
  const keySecret = bridgeEnv.razorpayKeySecret();
  if (!keyId || !keySecret) throw new Error("Razorpay is not configured");
  return { keyId, keySecret };
}

async function razorpayFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { keyId, keySecret } = requireRazorpayKeys();
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error("Razorpay request failed");
  return (await res.json()) as T;
}

type RzPayment = {
  id: string;
  order_id: string;
  status: string;
  amount: number;
  currency: string;
};

const loadBridgeMail = createServerOnlyFn(() => import("./mail.server"));

async function sendLicenseReceiptEmail(
  sql: Awaited<ReturnType<typeof getSql>>,
  userId: string,
  titleId: string,
  paymentId: string,
  packageLicense: boolean,
) {
  const { formatBrandedEmailHtml, sendTransactionalEmail } = await loadBridgeMail();
  const [profiles, titles] = await Promise.all([
    sql<{ email: string | null; display_name: string | null }>`
      select email, display_name from bridge_profiles where user_id = ${userId} limit 1
    `,
    sql<{ name: string }>`select name from bridge_titles where id = ${titleId} limit 1`,
  ]);
  const email = profiles[0]?.email?.trim();
  if (!email) return;
  const titleName = titles[0]?.name ?? "your licensed title";
  const subject = `Crayons Bridge licence payment confirmed: ${titleName}`;
  const textBody = `Payment received and licence entitlement recorded for ${titleName}. Payment reference: ${paymentId}. Open your Bridge buyer workspace: https://www.crayonspictures.in/buyer`;
  const htmlBody = formatBrandedEmailHtml(
    subject,
    `<p>Payment received and licence entitlement recorded for <strong>${titleName}</strong>.</p><p>Payment reference: ${paymentId}</p>`,
    { label: "Open buyer workspace", url: "https://www.crayonspictures.in/buyer" },
  );
  await sql`
    insert into bridge_notification_outbox (
      event_key, recipient_email, subject, text_body, html_body
    ) values (
      ${`bridge-license:${paymentId}`}, ${email}, ${subject}, ${textBody}, ${htmlBody}
    ) on conflict (event_key) do nothing
  `;
  const claimed = await sql<{
    id: string; recipient_email: string; subject: string; text_body: string; html_body: string | null;
    attempts: number;
  }>`
    update bridge_notification_outbox
    set status = 'sending', attempts = attempts + 1, processing_started_at = now(), updated_at = now()
    where event_key = ${`bridge-license:${paymentId}`}
      and next_attempt_at <= now()
      and (
        status in ('pending','failed')
        or (status = 'sending' and processing_started_at < now() - interval '10 minutes')
      )
    returning id, recipient_email, subject, text_body, html_body, attempts
  `;
  const outbox = claimed[0];
  if (!outbox) return;
  try {
    const result = await sendTransactionalEmail({
      to: outbox.recipient_email,
      subject: outbox.subject,
      text: outbox.text_body,
      html: outbox.html_body ?? undefined,
      category: packageLicense ? "bridge_package_license_captured" : "bridge_license_captured",
    });
    await sql`
      update bridge_notification_outbox
      set status = 'sent', sent_at = now(), provider_message_id = ${result.messageId ?? null},
          last_error = null, processing_started_at = null, updated_at = now()
      where id = ${outbox.id}::uuid
    `;
  } catch (error) {
    const message = error instanceof Error ? error.message : "mail_delivery_failed";
    await sql`
      update bridge_notification_outbox
      set status = 'failed',
          last_error = ${message.slice(0, 500)},
          next_attempt_at = now() + make_interval(mins => least(60, greatest(1, power(2, least(attempts, 6))::int))),
          processing_started_at = null,
          updated_at = now()
      where id = ${outbox.id}::uuid
    `;
    console.warn("Bridge licence receipt notification queued for retry", {
      paymentId,
      error: message,
    });
  }
}

export async function grantFromCapturedPayment(opts: {
  orderId: string;
  paymentId: string;
  actorUserId?: string | null;
}) {
  const captured = await razorpayFetch<RzPayment>(`/payments/${opts.paymentId}`);
  if (captured.status !== "captured") {
    throw new Error("Payment is not captured");
  }
  if (captured.order_id !== opts.orderId) {
    throw new Error("Payment does not match order");
  }
  const sql = await getSql();
  const rows = await sql<{
    id: string;
    user_id: string;
    title_id: string | null;
    amount_paise: number;
    status: string;
    currency: string;
    provider_payment_id: string | null;
    package_id: string | null;
    purpose: string;
    provider: string;
  }>`
    select id, user_id, title_id, package_id, amount_paise, status, currency, provider_payment_id, purpose, provider
    from bridge_payments where provider_order_id = ${opts.orderId} limit 1
  `;
  const payment = rows[0];
  if (!payment) throw new Error("Unknown order");
  if (captured.amount !== payment.amount_paise || captured.currency !== payment.currency || payment.currency !== "INR") {
    throw new Error("Amount or currency mismatch");
  }
  if (payment.provider_payment_id && payment.provider_payment_id !== opts.paymentId) {
    throw new Error("Order already linked to another payment");
  }
  if (opts.actorUserId && opts.actorUserId !== payment.user_id) {
    throw new Error("Payment does not belong to this account");
  }

  if (!payment.title_id) {
    await sql`
      update bridge_payments
      set status = 'captured', provider_payment_id = ${opts.paymentId}, verified_at = now()
      where id = ${payment.id} and status <> 'captured'
    `;
    return { paymentId: payment.id, entitled: false };
  }
  if (payment.purpose !== "title_license" || payment.provider !== "razorpay") {
    throw new Error("Payment is not a Bridge title-licensing order");
  }

  // Re-check buyer visibility immediately before granting a new title entitlement.
  // A retry after our own capture can finish an interrupted idempotent grant.
  if (payment.status !== "captured") {
    await assertBuyerPublishable(payment.title_id);
  }

  if (payment.package_id) {
    const pkg = await sql<{ id: string; title_id: string; status: string; delivery_status: string }>`
      select id, title_id, status, delivery_status
      from bridge_license_packages
      where id = ${payment.package_id} and title_id = ${payment.title_id}
      limit 1
    `;
    if (!pkg[0]) throw new Error("License package not found");
    if (!["IN_NEGOTIATION", "LICENSED"].includes(pkg[0].status)) {
      throw new Error("License package is not in an active buyer negotiation");
    }
    await sql`
      update bridge_payments
      set status = 'captured', provider_payment_id = ${opts.paymentId}, verified_at = now()
      where id = ${payment.id} and status <> 'captured'
    `;
    await sql`
      insert into bridge_package_entitlements (package_id, title_id, buyer_user_id, payment_id)
      values (${pkg[0].id}, ${payment.title_id}, ${payment.user_id}, ${payment.id})
      on conflict (package_id, buyer_user_id) do nothing
    `;
    await sql`
      update bridge_license_packages
      set status = 'LICENSED', buyer_user_id = ${payment.user_id}, payment_id = ${payment.id}, updated_at = now()
      where id = ${pkg[0].id}
    `;
    await writeAudit({
      actorUserId: opts.actorUserId ?? payment.user_id,
      action: "licensing.language_package_licensed",
      entityType: "bridge_license_package",
      entityId: pkg[0].id,
      metadata: { titleId: payment.title_id, paymentId: payment.id },
    });
    await sendLicenseReceiptEmail(sql, payment.user_id, payment.title_id, payment.id, true);
    return { paymentId: payment.id, entitled: true, titleId: payment.title_id, packageId: pkg[0].id };
  }

  await sql`
    update bridge_payments
    set status = 'captured', provider_payment_id = ${opts.paymentId}, verified_at = now()
    where id = ${payment.id} and status <> 'captured'
  `;
  await sql`
    insert into bridge_entitlements (user_id, title_id, payment_id, access_type)
    values (${payment.user_id}, ${payment.title_id}, ${payment.id}, ${"license"})
    on conflict (user_id, title_id, access_type) do nothing
  `;

  const title = await loadTitle(payment.title_id);
  if (title && (title.status === "LIVE_FOR_BUYERS" || title.status === "IN_NEGOTIATION")) {
    await recordTransition({
      titleId: title.id,
      from: title.status,
      to: "LICENSED",
      actorUserId: opts.actorUserId ?? payment.user_id,
      note: "razorpay captured",
    });
  }

  await writeAudit({
    actorUserId: opts.actorUserId ?? payment.user_id,
    action: "payment.captured",
    entityType: "bridge_payment",
    entityId: payment.id,
    metadata: { titleId: payment.title_id },
  });
  await sendLicenseReceiptEmail(sql, payment.user_id, payment.title_id, payment.id, false);

  return { paymentId: payment.id, entitled: true, titleId: payment.title_id };
}

export const getCheckoutConfig = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    await requireVerifiedActor(context.userId);
    const { keyId } = requireRazorpayKeys();
    return { keyId };
  });

export const createLicenseOrder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      titleId: z.string().min(8),
      packageId: z.string().uuid().optional(),
      idempotencyKey: z.string().min(8).max(80),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "payment.create_order");
    const title = await loadTitle(data.titleId);
    if (!title || (!canReadTitle(actor, title) && actor.accountType !== "buyer")) throw new Error("Not found");
    await assertBuyerPublishable(title.id);
    const sql = await getSql();
    if (title.status !== "LIVE_FOR_BUYERS" && title.status !== "IN_NEGOTIATION" && title.status !== "LICENSED" && title.status !== "DELIVERED") {
      throw new Error("Title is not open for a new license order");
    }
    let amountPaise = title.licensingFeePaise;
    if (data.packageId) {
      const pkg = await sql<{ id: string; title_id: string; price_paise: number; status: string }>`
        select id, title_id, price_paise, status
        from bridge_license_packages
        where id = ${data.packageId} and title_id = ${title.id}
        limit 1
      `;
      if (!pkg[0] || !["READY", "IN_NEGOTIATION"].includes(pkg[0].status)) throw new Error("License package is not available");
      amountPaise = Number(pkg[0].price_paise);
    }
    if (amountPaise <= 0) throw new Error("Licensing price is not set");
    const { keyId } = requireRazorpayKeys();
    const existing = await sql<{
      id: string;
      provider_order_id: string | null;
      amount_paise: number;
      title_id: string | null;
      status: string;
      package_id: string | null;
    }>`
      select id, provider_order_id, amount_paise, title_id, package_id, status
      from bridge_payments
      where user_id = ${actor.userId} and purpose = ${"title_license"} and idempotency_key = ${data.idempotencyKey}
      limit 1
    `;
    if (existing[0] && (existing[0].title_id !== title.id || (existing[0].package_id ?? null) !== (data.packageId ?? null))) {
      throw new Error("Idempotency key belongs to another title or package");
    }
    if (existing[0]?.provider_order_id) {
      return {
        orderId: existing[0].provider_order_id,
        amountPaise: existing[0].amount_paise,
        currency: "INR",
        keyId,
        paymentRecordId: existing[0].id,
      };
    }

    const rz = await razorpayFetch<{ id: string; amount: number; currency: string }>("/orders", {
      method: "POST",
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt: data.idempotencyKey.slice(0, 40),
        notes: { titleId: title.id, packageId: data.packageId ?? "", userId: actor.userId },
      }),
    });

    const id = randomBytes(16).toString("hex");
    const inserted = await sql<{ id: string }>`
      insert into bridge_payments (
        id, user_id, title_id, package_id, purpose, provider_order_id, amount_paise, currency, status, idempotency_key
      ) values (
        ${id}, ${actor.userId}, ${title.id}, ${data.packageId ?? null}, ${"title_license"}, ${rz.id},
        ${amountPaise}, ${"INR"}, ${"created"}, ${data.idempotencyKey}
      )
      on conflict (user_id, purpose, idempotency_key) do nothing
      returning id
    `;
    if (!inserted[0]) {
      const winner = await sql<{ id: string; title_id: string | null; package_id: string | null; provider_order_id: string | null; amount_paise: number }>`
        select id, title_id, package_id, provider_order_id, amount_paise from bridge_payments
        where user_id = ${actor.userId} and purpose = ${"title_license"} and idempotency_key = ${data.idempotencyKey}
        limit 1
      `;
      if (!winner[0]?.provider_order_id || winner[0].title_id !== title.id || (winner[0].package_id ?? null) !== (data.packageId ?? null)) {
        throw new Error("Idempotency key belongs to another title/package or order is unavailable");
      }
      return {
        orderId: winner[0].provider_order_id,
        amountPaise: winner[0].amount_paise,
        currency: "INR",
        keyId,
        paymentRecordId: winner[0].id,
      };
    }

    if (data.packageId) {
      await sql`
        update bridge_license_packages
        set status = 'IN_NEGOTIATION', buyer_user_id = ${actor.userId}, updated_at = now()
        where id = ${data.packageId} and title_id = ${title.id}
      `;
    } else if (title.status === "LIVE_FOR_BUYERS") {
      await recordTransition({
        titleId: title.id,
        from: "LIVE_FOR_BUYERS",
        to: "IN_NEGOTIATION",
        actorUserId: actor.userId,
        note: "license order opened",
      });
    }

    await writeAudit({
      actorUserId: actor.userId,
      action: "payment.order_created",
      entityType: "bridge_payment",
      entityId: id,
      metadata: { titleId: title.id, packageId: data.packageId ?? null },
    });

    return {
      orderId: rz.id,
      amountPaise,
      currency: "INR",
      keyId,
      paymentRecordId: id,
    };
  });

export const verifyLicensePayment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      orderId: z.string().min(4),
      paymentId: z.string().min(4),
      signature: z.string().min(8),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const { keySecret } = requireRazorpayKeys();
    const ok = verifyRazorpaySignature({
      secret: keySecret,
      body: paymentVerifyBody(data.orderId, data.paymentId),
      signature: data.signature,
    });
    if (!ok) throw new Error("Invalid payment signature");
    return grantFromCapturedPayment({
      orderId: data.orderId,
      paymentId: data.paymentId,
      actorUserId: actor.userId,
    });
  });

export const listOwnEntitlements = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "entitlement.read_own");
    const sql = await getSql();
    const rows = await sql<{
      title_id: string;
      payment_id: string;
      access_type: string;
      created_at: string | Date;
    }>`
      select title_id, payment_id, access_type, created_at
      from bridge_entitlements where user_id = ${actor.userId}
      order by created_at desc
    `;
    return {
      entitlements: rows.map((r) => ({
        titleId: r.title_id,
        paymentId: r.payment_id,
        accessType: r.access_type,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      })),
    };
  });

async function processNetworkSubmissionCapturedPayment(orderId: string, paymentId: string) {
  const sql = await getSql();
  const existing = await sql<{
    submission_id: string;
    owner_user_id: string;
  }>`
    select submission_id, owner_user_id
    from bridge_network_submission_payments
    where provider_order_id = ${orderId}
    limit 1
  `;
  if (!existing[0]) return null;

  const captured = await razorpayFetch<RzPayment>(`/payments/${encodeURIComponent(paymentId)}`);
  if (captured.status !== "captured" || captured.order_id !== orderId) {
    throw new Error("Network submission payment is not captured against this order");
  }

  return sql.transaction(async (tx) => {
    const rows = await tx<{
      submission_id: string;
      owner_user_id: string;
      amount_minor: number;
      currency: string;
      payment_status: string;
      provider_payment_id: string | null;
    }>`
      select submission_id, owner_user_id, amount_minor, currency,
             payment_status, provider_payment_id
      from bridge_network_submission_payments
      where provider_order_id = ${orderId}
      for update
    `;
    const payment = rows[0];
    if (!payment) throw new Error("Network submission payment disappeared");
    if (captured.amount !== Number(payment.amount_minor) || captured.currency !== payment.currency || payment.currency !== "INR") {
      throw new Error("Network submission payment amount or currency mismatch");
    }
    if (payment.payment_status === "CAPTURED") {
      if (payment.provider_payment_id !== paymentId) {
        throw new Error("Network submission order is already linked to another captured payment");
      }
      return { submissionId: payment.submission_id, alreadyCaptured: true };
    }
    if (payment.payment_status === "REFUNDED") {
      throw new Error("A refunded network submission payment cannot be captured again");
    }

    await tx`
      update bridge_network_submission_payments
      set provider_payment_id = ${paymentId},
          payment_status = 'CAPTURED',
          signature_verified_at = coalesce(signature_verified_at, now()),
          captured_at = coalesce(captured_at, now()),
          updated_at = now()
      where submission_id = ${payment.submission_id}
    `;
    await tx`
      update bridge_story_concept_submissions
      set payment_verified_at = coalesce(payment_verified_at, now()),
          updated_at = now()
      where id = ${payment.submission_id}
    `;
    await tx`
      insert into bridge_network_submission_events
        (submission_id, actor_user_id, action, from_status, to_status, reason, metadata)
      values
        (${payment.submission_id}, ${payment.owner_user_id}, 'PAYMENT_CAPTURED_WEBHOOK',
         ${payment.payment_status}, 'CAPTURED', null,
         jsonb_build_object('provider', 'RAZORPAY', 'paymentId', ${paymentId}, 'orderId', ${orderId}))
    `;
    return { submissionId: payment.submission_id, alreadyCaptured: false };
  });
}

export async function ingestRazorpayWebhook(rawBody: string, signature: string | null) {
  const secret = bridgeEnv.razorpayWebhookSecret();
  if (!secret) throw new Error("Razorpay webhook is not configured");
  const ok = verifyRazorpaySignature({ secret, body: rawBody, signature });
  if (!ok) throw new Error("Invalid webhook signature");
  const payload = JSON.parse(rawBody) as {
    event?: string;
    payload?: { payment?: { entity?: RzPayment & { notes?: Record<string, string> } } };
  };
  const eventName = payload.event ?? "unknown";
  const payment = payload.payload?.payment?.entity;
  const eventId =
    payment?.id && eventName ? `${eventName}:${payment.id}` : createHash("sha256").update(rawBody).digest("hex");
  const payloadHash = createHash("sha256").update(rawBody).digest("hex");
  const sql = await getSql();
  await sql`
    insert into bridge_webhook_events (event_id, event_name, payload_hash, status)
    values (${eventId}, ${eventName}, ${payloadHash}, ${"received"})
    on conflict (event_id) do nothing
  `;
  const existing = await sql<{ status: string; payload_hash: string }>`
    select status, payload_hash from bridge_webhook_events where event_id = ${eventId}
  `;
  if (existing[0]?.payload_hash !== payloadHash) throw new Error("Webhook event ID collision");
  if (existing[0]?.status === "processed") return { duplicate: true };
  const claimToken = randomBytes(16).toString("hex");
  const claim = await sql<{ event_id: string }>`
    update bridge_webhook_events
    set status = ${"processing"},
        processing_started_at = now(),
        processing_token = ${claimToken},
        attempts = attempts + 1
    where event_id = ${eventId}
      and (
        status in ('received', 'failed')
        or (status = 'processing' and processing_started_at < now() - interval '2 minutes')
      )
    returning event_id
  `;
  if (!claim[0]) throw new Error("Webhook event is already processing");
  try {
    if (eventName === "payment.captured" && payment?.id && payment.order_id) {
      const networkPayment = await processNetworkSubmissionCapturedPayment(payment.order_id, payment.id);
      if (!networkPayment) {
        await grantFromCapturedPayment({
          orderId: payment.order_id,
          paymentId: payment.id,
        });
      }
    }
    const completed = await sql<{ event_id: string }>`
      update bridge_webhook_events
      set status = ${"processed"},
          processed_at = now(),
          processing_started_at = null,
          processing_token = null
      where event_id = ${eventId} and processing_token = ${claimToken}
      returning event_id
    `;
    if (!completed[0]) throw new Error("Webhook processing lease was superseded");
    return { duplicate: false, eventName };
  } catch (error) {
    await sql`
      update bridge_webhook_events
      set status = ${"failed"}, processing_started_at = null, processing_token = null
      where event_id = ${eventId} and processing_token = ${claimToken}
    `;
    throw error;
  }
}


/**
 * Network submission checkout is deliberately Test-Mode only. The amount is
 * loaded from the server-certified fee table; clients never submit an amount.
 * No order is created while the fee is disabled or uncertified.
 */
export const createNetworkSubmissionTestOrder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ submissionId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Creator or Studio account required");
    const { keyId } = requireRazorpayKeys();
    if (!keyId.startsWith("rzp_test_")) {
      throw new Error("Network submission checkout requires Razorpay Test Mode keys. Live checkout is disabled.");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const owners = await tx<{ id: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null; network_submission_status: string }>`
        select s.id, t.owner_user_id, t.owner_account_type, t.owner_organization_id,
               s.network_submission_status
        from bridge_story_concept_submissions s
        join bridge_titles t on t.id = s.title_id
        where s.id = ${data.submissionId}
        for update of s
      `;
      const submission = owners[0];
      if (!submission) throw new Error("Submission not found");
      const owns = submission.owner_user_id === actor.userId ||
        (submission.owner_account_type === "studio" && Boolean(actor.organizationId) &&
         submission.owner_organization_id === actor.organizationId);
      if (!owns) throw new Error("Forbidden");
      if (!["DRAFT", "PAYMENT_PENDING"].includes(submission.network_submission_status)) {
        throw new Error("This submission is not eligible for checkout");
      }

      const fees = await tx<{ amount_minor: number; currency: string; certified: boolean; enabled: boolean }>`
        select amount_minor, currency, certified, enabled
        from bridge_network_submission_fee_config
        where code = 'STORY_CONCEPT_NETWORK_SUBMISSION'
        limit 1
      `;
      const fee = fees[0];
      if (!fee?.certified || !fee.enabled || !Number.isSafeInteger(Number(fee.amount_minor)) || Number(fee.amount_minor) <= 0) {
        throw new Error("Submission checkout is disabled until Super Admin certifies and enables the fee.");
      }
      if (fee.currency !== "INR") throw new Error("Only INR submission fees are supported");

      await tx`
        insert into bridge_network_submission_payments
          (submission_id, owner_user_id, amount_minor, currency, payment_status)
        values (${data.submissionId}, ${actor.userId}, ${Number(fee.amount_minor)}, 'INR', 'PENDING')
        on conflict (submission_id) do nothing
      `;
      const existing = await tx<{ provider_order_id: string | null; amount_minor: number; payment_status: string }>`
        select provider_order_id, amount_minor, payment_status
        from bridge_network_submission_payments
        where submission_id = ${data.submissionId}
        for update
      `;
      const payment = existing[0];
      if (!payment || payment.amount_minor !== Number(fee.amount_minor)) {
        throw new Error("Existing submission payment does not match the certified fee");
      }
      if (payment.payment_status === "CAPTURED") {
        throw new Error("This submission has already been paid");
      }
      let orderId = payment.provider_order_id;
      if (!orderId) {
        const order = await razorpayFetch<{ id: string; amount: number; currency: string }>("/orders", {
          method: "POST",
          body: JSON.stringify({
            amount: Number(fee.amount_minor),
            currency: "INR",
            receipt: `network-${data.submissionId.slice(0, 24)}`,
            notes: { purpose: "network_submission", submission_id: data.submissionId, owner_user_id: actor.userId },
          }),
        });
        if (!order.id || order.amount !== Number(fee.amount_minor) || order.currency !== "INR") {
          throw new Error("Razorpay returned an order that does not match the certified fee");
        }
        orderId = order.id;
        await tx`
          update bridge_network_submission_payments
          set provider_order_id = ${orderId}, updated_at = now()
          where submission_id = ${data.submissionId} and provider_order_id is null
        `;
      }
      await tx`
        update bridge_story_concept_submissions
        set network_submission_status = 'PAYMENT_PENDING',
            fee_amount_minor = ${Number(fee.amount_minor)},
            fee_currency = 'INR',
            updated_at = now()
        where id = ${data.submissionId}
      `;
      return { orderId, amount: Number(fee.amount_minor), currency: "INR" as const, keyId };
    });
  });

export const verifyNetworkSubmissionTestPayment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    submissionId: z.string().uuid(),
    orderId: z.string().min(8).max(80),
    paymentId: z.string().min(8).max(80),
    signature: z.string().min(32).max(256),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Creator or Studio account required");
    const { keyId, keySecret } = requireRazorpayKeys();
    if (!keyId.startsWith("rzp_test_")) {
      throw new Error("Network submission payment verification is restricted to Razorpay Test Mode.");
    }
    if (!verifyRazorpaySignature({
      secret: keySecret,
      body: paymentVerifyBody(data.orderId, data.paymentId),
      signature: data.signature,
    })) throw new Error("Razorpay checkout signature verification failed");

    const captured = await razorpayFetch<RzPayment>(`/payments/${encodeURIComponent(data.paymentId)}`);
    if (captured.status !== "captured" || captured.order_id !== data.orderId) {
      throw new Error("Razorpay payment is not captured against this order");
    }

    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{
        owner_user_id: string; provider_order_id: string | null; amount_minor: number;
        currency: string; payment_status: string;
      }>`
        select owner_user_id, provider_order_id, amount_minor, currency, payment_status
        from bridge_network_submission_payments
        where submission_id = ${data.submissionId}
        for update
      `;
      const payment = rows[0];
      if (!payment || payment.owner_user_id !== actor.userId) throw new Error("Payment record not found for this account");
      if (payment.provider_order_id !== data.orderId) throw new Error("Payment order does not match this submission");
      if (captured.amount !== Number(payment.amount_minor) || captured.currency !== payment.currency || payment.currency !== "INR") {
        throw new Error("Captured payment amount or currency does not match the certified fee");
      }
      if (payment.payment_status === "CAPTURED") {
        const linkedPayment = await tx<{ provider_payment_id: string | null }>`
          select provider_payment_id
          from bridge_network_submission_payments
          where submission_id = ${data.submissionId}
          limit 1
        `;
        if (linkedPayment[0]?.provider_payment_id !== data.paymentId) {
          throw new Error("Submission is already linked to a different captured payment");
        }
        return { alreadyVerified: true };
      }
      await tx`
        update bridge_network_submission_payments
        set provider_payment_id = ${data.paymentId},
            payment_status = 'CAPTURED',
            signature_verified_at = now(),
            captured_at = now(),
            updated_at = now()
        where submission_id = ${data.submissionId}
      `;
      await tx`
        update bridge_story_concept_submissions
        set payment_verified_at = now(), updated_at = now()
        where id = ${data.submissionId}
      `;
      await tx`
        insert into bridge_network_submission_events
          (submission_id, actor_user_id, action, from_status, to_status, reason, metadata)
        values
          (${data.submissionId}, ${actor.userId}, 'PAYMENT_CAPTURE_VERIFIED',
           'PENDING', 'CAPTURED', null,
           jsonb_build_object('provider', 'RAZORPAY_TEST', 'paymentId', ${data.paymentId}))
      `;
      return { alreadyVerified: false };
    });
    await writeAudit({
      actorUserId: actor.userId,
      action: "network_submission.payment_captured",
      entityType: "bridge_story_concept_submission",
      entityId: data.submissionId,
      metadata: { testMode: true, paymentId: data.paymentId, alreadyVerified: result.alreadyVerified },
    });
    return { verified: true, ...result };
  });
