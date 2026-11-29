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
  fee?: number | null;
  tax?: number | null;
};

const loadBridgeMail = createServerOnlyFn(() => import("./mail.server"));

async function queueStoryConceptNotification(
  sql: Awaited<ReturnType<typeof getSql>>,
  userId: string,
  eventKey: string,
  subject: string,
  textBody: string,
) {
  const profiles = await sql<{ email: string | null }>`
    select email from bridge_profiles where user_id = ${userId} limit 1
  `;
  const email = profiles[0]?.email?.trim();
  if (!email) return;
  await sql`
    insert into bridge_notification_outbox(event_key,recipient_email,subject,text_body,html_body)
    values (${eventKey},${email},${subject},${textBody},null)
    on conflict (event_key) do nothing
  `;
}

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
    service_code: string | null;
    subtotal_paise: number | null;
    tax_paise: number | null;
    pricing_rate_version: number | null;
    tax_rate_id: string | null;
  }>`
    select id, user_id, title_id, package_id, amount_paise, status, currency, provider_payment_id, purpose, provider,
           service_code, subtotal_paise, tax_paise, pricing_rate_version, tax_rate_id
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

  if (payment.purpose === "story_concept_submission") {
    if (!payment.title_id || payment.provider !== "razorpay" ||
        payment.service_code !== "STORY_CONCEPT_NETWORK_SUBMISSION" ||
        payment.subtotal_paise == null || payment.tax_paise == null ||
        Number(payment.subtotal_paise) + Number(payment.tax_paise) !== Number(payment.amount_paise)) {
      throw new Error("Invalid Story / Concept payment record");
    }
    const concepts = await sql<{ id: string; payment_status: string }>`
      select id, payment_status
      from bridge_story_concept_submissions
      where title_id = ${payment.title_id}
      limit 1
    `;
    const concept = concepts[0];
    if (!concept || concept.payment_status === "REFUNDED") {
      throw new Error("Story / Concept submission is not eligible for payment");
    }
    const capturedRows = await sql<{ id: string }>`
      update bridge_payments
      set status = 'captured', provider_payment_id = ${opts.paymentId},
          provider_fee_paise = coalesce(${captured.fee ?? null}, provider_fee_paise),
          provider_tax_paise = coalesce(${captured.tax ?? null}, provider_tax_paise),
          verified_at = coalesce(verified_at, now())
      where id = ${payment.id}
        and (provider_payment_id is null or provider_payment_id = ${opts.paymentId})
      returning id
    `;
    if (!capturedRows[0]) throw new Error("Payment was already linked to another provider payment");
    const paidRows = await sql<{ id: string }>`
      update bridge_story_concept_submissions
      set payment_status = 'PAID',
          payment_id = ${payment.id},
          paid_at = coalesce(paid_at, now()),
          updated_at = now()
      where id = ${concept.id}
        and payment_status <> 'REFUNDED'
      returning id
    `;
    if (!paidRows[0]) throw new Error("Story / Concept submission could not be marked paid");
    await sql`
      insert into bridge_financial_ledger (
        title_id, payment_id, service_code, entry_type, classification,
        amount_paise, currency, reference, metadata, idempotency_key, source_event_id
      ) values (
        ${payment.title_id}, ${payment.id}, ${payment.service_code},
        'REVENUE', 'BILLABLE', ${Number(payment.subtotal_paise)}, 'INR',
        'story_concept_submission',
        ${JSON.stringify({ conceptId: concept.id, rateVersion: payment.pricing_rate_version, taxRateId: payment.tax_rate_id, taxPaise: Number(payment.tax_paise), providerPaymentId: opts.paymentId })}::jsonb,
        ${`story-concept-revenue:${payment.id}`}, ${opts.paymentId}
      ) on conflict (idempotency_key) do nothing
    `;
    if (Number(payment.tax_paise) > 0) {
      await sql`
        insert into bridge_financial_ledger (
          title_id, payment_id, service_code, entry_type, classification,
          amount_paise, currency, reference, metadata, idempotency_key, source_event_id
        ) values (
          ${payment.title_id}, ${payment.id}, ${payment.service_code},
          'TAX', 'BILLABLE', ${Number(payment.tax_paise)}, 'INR',
          'story_concept_submission_tax',
          ${JSON.stringify({ conceptId: concept.id, taxRateId: payment.tax_rate_id, providerPaymentId: opts.paymentId })}::jsonb,
          ${`story-concept-tax:${payment.id}`}, ${opts.paymentId}
        ) on conflict (idempotency_key) do nothing
      `;
    }
    await writeAudit({
      actorUserId: opts.actorUserId ?? payment.user_id,
      action: "story_concept.payment_captured",
      entityType: "bridge_story_concept_submission",
      entityId: concept.id,
      metadata: { titleId: payment.title_id, paymentId: payment.id, providerPaymentId: opts.paymentId },
    });
    await queueStoryConceptNotification(
      sql,
      payment.user_id,
      `story-concept-payment:${payment.id}`,
      "Crayons Bridge Story & Concept payment confirmed",
      `Your Story / Concept submission payment is verified. Reference: ${opts.paymentId}. Your curation review has not started automatically; Crayons Pictures will complete the intake check and provide a written outcome within the published service timeframe.`,
    );
    return { paymentId: payment.id, entitled: false, conceptPaid: true, titleId: payment.title_id };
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
      await grantFromCapturedPayment({
        orderId: payment.order_id,
        paymentId: payment.id,
      });
    } else if (eventName === "payment.failed" && payment?.id && payment.order_id) {
      const failed = await sql.query<{ id: string; user_id: string; title_id: string | null }>(
        "update bridge_payments set status='failed',provider_failure_reason=$1 where provider_order_id=$2 and purpose='story_concept_submission' and status in ('created','failed') returning id,user_id,title_id",
        [String((payment as RzPayment & { error_description?: string }).error_description ?? "razorpay_payment_failed").slice(0, 500), payment.order_id],
      );
      if (failed[0]) {
        await writeAudit({
          actorUserId: "razorpay-webhook",
          action: "story_concept.payment_failed",
          entityType: "bridge_payment",
          entityId: failed[0].id,
          metadata: { titleId: failed[0].title_id, providerPaymentId: payment.id },
        });
      }
    } else if (eventName === "refund.processed" || eventName === "refund.failed") {
      const refund = (payload.payload as {
        refund?: { entity?: { id?: string; payment_id?: string; amount?: number; status?: string } };
      } | undefined)?.refund?.entity;
      if (refund?.id && refund.payment_id && refund.amount != null) {
        if (eventName === "refund.processed") {
          await processStoryConceptRefundWebhook({
            refundId: refund.id,
            paymentId: refund.payment_id,
            amountPaise: refund.amount,
            providerStatus: refund.status ?? eventName,
          });
        } else {
          const failed = await sql.query<{ submission_id: string }>(
            "update public.bridge_story_concept_refunds set status='FAILED',provider_refund_id=$1,provider_status=$2,updated_at=now() where payment_id=(select id from public.bridge_payments where provider_payment_id=$3 limit 1) and status in ('REQUESTED','PROCESSING') and amount_paise=$4 returning submission_id",
            [refund.id, refund.status ?? eventName, refund.payment_id, refund.amount],
          );
          if (failed[0]) {
            await sql.query(
              "insert into public.bridge_story_concept_review_events(submission_id,event_type,actor_user_id,payload) values($1,'REFUND_FAILED','razorpay-webhook',$2::jsonb)",
              [failed[0].submission_id, JSON.stringify({ refundId: refund.id, providerStatus: refund.status ?? eventName })],
            );
            await sql.query(
              "update public.bridge_story_concept_submissions set refund_requested_at=null,updated_at=now() where id=$1 and payment_status='PAID'",
              [failed[0].submission_id],
            );
          }
        }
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


type StoryConceptPricing = {
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  rateVersion: number;
  taxRateId: string;
  taxRatePercent: number;
};

async function loadStoryConceptPricing(sql: Awaited<ReturnType<typeof getSql>>): Promise<StoryConceptPricing> {
  const rates = await sql.query<{
    base_price_paise: number | null;
    cost_basis_paise: number | null;
    target_margin_percent: number | null;
    version: number;
  }>(
    "select r.base_price_paise,r.cost_basis_paise,r.target_margin_percent,r.version from public.bridge_service_catalog c join public.bridge_service_rates r on r.service_code=c.code where c.code=$1 and c.active=true and c.customer_visible=true and r.active=true and r.currency='INR' and r.effective_from<=now() and (r.effective_to is null or r.effective_to>now()) order by r.effective_from desc,r.version desc limit 1",
    ["STORY_CONCEPT_NETWORK_SUBMISSION"],
  );
  const rate = rates[0];
  if (!rate || rate.base_price_paise === null || Number(rate.base_price_paise) <= 0 ||
      rate.cost_basis_paise === null || rate.target_margin_percent === null) {
    throw new Error("Story / Concept submission fee is not certified yet. No payment has been requested.");
  }
  const taxes = await sql.query<{ id: string; rate_percent: number }>(
    "select id,rate_percent from public.bridge_tax_rates where active=true and currency='INR' and service_code=$1 and effective_from<=now() and (effective_to is null or effective_to>now()) order by effective_from desc limit 1",
    ["STORY_CONCEPT_NETWORK_SUBMISSION"],
  );
  const tax = taxes[0];
  if (!tax) throw new Error("Story / Concept tax configuration is not certified yet. No payment has been requested.");
  const subtotalPaise = Number(rate.base_price_paise);
  if (subtotalPaise !== 149900) {
    throw new Error("The approved introductory Story / Concept fee is ₹1,499 before GST; the configured Finance rate does not match.");
  }
  const taxRatePercent = Number(tax.rate_percent);
  const taxPaise = Math.round(subtotalPaise * taxRatePercent / 100);
  return {
    subtotalPaise,
    taxPaise,
    totalPaise: subtotalPaise + taxPaise,
    rateVersion: Number(rate.version),
    taxRateId: tax.id,
    taxRatePercent,
  };
}

/**
 * Story / Concept network fee. Customer checkout is enabled only when Finance has
 * activated the service and configured an effective, costed INR rate and tax rate.
 */
export const getStoryConceptFee = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Creator or Studio account required");
    }
    assertPermission(actor, "title.create");
    const sql = await getSql();
    try {
      const pricing = await loadStoryConceptPricing(sql);
      return {
        available: true,
        amountPaise: pricing.totalPaise,
        subtotalPaise: pricing.subtotalPaise,
        taxPaise: pricing.taxPaise,
        currency: "INR",
        rateVersion: pricing.rateVersion,
        taxRateId: pricing.taxRateId,
        taxRatePercent: pricing.taxRatePercent,
      };
    } catch (error) {
      if (error instanceof Error && /fee is not certified|tax configuration is not certified|approved Story \/ Concept fee is/.test(error.message)) {
        return {
          available: false,
          amountPaise: null,
          subtotalPaise: null,
          taxPaise: null,
          currency: "INR",
          rateVersion: null,
          taxRateId: null,
          taxRatePercent: null,
        };
      }
      throw error;
    }
  });

export const createStoryConceptOrder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8).max(80),
    idempotencyKey: z.string().min(8).max(80),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Creator or Studio account required");
    }
    assertPermission(actor, "title.create");
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) {
      throw new Error("Story / Concept submission not found");
    }
    const sql = await getSql();
    const typeRows = await sql<{ submission_type: string | null }>`
      select submission_type from bridge_titles where id = ${title.id} limit 1
    `;
    if (typeRows[0]?.submission_type !== "story_concept") {
      throw new Error("Story / Concept submission not found");
    }
    const conceptRows = await sql<{ id: string; payment_status: string }>`
      select c.id, c.payment_status
      from bridge_story_concept_submissions c
      where c.title_id = ${title.id}
      limit 1
    `;
    const concept = conceptRows[0];
    if (!concept || concept.payment_status === "REFUNDED") {
      throw new Error("This Story / Concept submission cannot be paid");
    }
    if (concept.payment_status === "PAID") {
      throw new Error("This Story / Concept submission is already paid");
    }

    const pricing = await loadStoryConceptPricing(sql);
    const amountPaise = pricing.totalPaise;
    const { keyId } = requireRazorpayKeys();
    const existing = await sql<{
      id: string; title_id: string | null; provider_order_id: string | null; amount_paise: number; status: string;
    }>`
      select id, title_id, provider_order_id, amount_paise, status
      from bridge_payments
      where user_id = ${actor.userId}
        and purpose = 'story_concept_submission'
        and idempotency_key = ${data.idempotencyKey}
      limit 1
    `;
    if (existing[0]) {
      if (existing[0].title_id !== title.id) {
        throw new Error("Idempotency key belongs to another Story / Concept submission");
      }
      if (Number(existing[0].amount_paise) !== amountPaise) {
        throw new Error("The configured fee changed. Start a fresh payment attempt.");
      }
      if (existing[0].provider_order_id) {
        return {
          orderId: existing[0].provider_order_id,
          amountPaise: Number(existing[0].amount_paise),
          currency: "INR",
          keyId,
          paymentRecordId: existing[0].id,
        };
      }
    }

    const rz = await razorpayFetch<{ id: string; amount: number; currency: string }>("/orders", {
      method: "POST",
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt: data.idempotencyKey.slice(0, 40),
        notes: {
          purpose: "story_concept_submission",
          titleId: title.id,
          conceptId: concept.id,
          userId: actor.userId,
          rateVersion: String(pricing.rateVersion),
          subtotalPaise: String(pricing.subtotalPaise),
          taxPaise: String(pricing.taxPaise),
          taxRateId: pricing.taxRateId,
        },
      }),
    });
    if (rz.amount !== amountPaise || rz.currency !== "INR") {
      throw new Error("Razorpay order amount verification failed");
    }

    const paymentId = randomBytes(16).toString("hex");
    const inserted = await sql<{ id: string }>`
      insert into bridge_payments (
        id, user_id, title_id, purpose, provider, provider_order_id,
        amount_paise, currency, status, idempotency_key, service_code,
        subtotal_paise, tax_paise, pricing_rate_version, tax_rate_id
      ) values (
        ${paymentId}, ${actor.userId}, ${title.id}, 'story_concept_submission',
        'razorpay', ${rz.id}, ${amountPaise}, 'INR', 'created', ${data.idempotencyKey},
        'STORY_CONCEPT_NETWORK_SUBMISSION', ${pricing.subtotalPaise},
        ${pricing.taxPaise}, ${pricing.rateVersion}, ${pricing.taxRateId}
      )
      on conflict (user_id, purpose, idempotency_key) do nothing
      returning id
    `;
    if (!inserted[0]) {
      const winner = await sql<{ id: string; title_id: string | null; provider_order_id: string | null; amount_paise: number }>`
        select id, title_id, provider_order_id, amount_paise
        from bridge_payments
        where user_id = ${actor.userId}
          and purpose = 'story_concept_submission'
          and idempotency_key = ${data.idempotencyKey}
        limit 1
      `;
      if (!winner[0]?.provider_order_id || winner[0].title_id !== title.id || Number(winner[0].amount_paise) !== amountPaise) {
        throw new Error("A payment order is already being created. Retry shortly.");
      }
      return {
        orderId: winner[0].provider_order_id,
        amountPaise,
        currency: "INR",
        keyId,
        paymentRecordId: winner[0].id,
      };
    }
    await writeAudit({
      actorUserId: actor.userId,
      action: "story_concept.payment_order_created",
      entityType: "bridge_story_concept_submission",
      entityId: concept.id,
      metadata: {
        titleId: title.id, paymentId, orderId: rz.id, amountPaise,
        subtotalPaise: pricing.subtotalPaise, taxPaise: pricing.taxPaise,
        rateVersion: pricing.rateVersion, taxRateId: pricing.taxRateId,
      },
    });
    return {
      orderId: rz.id, amountPaise, currency: "INR", keyId, paymentRecordId: paymentId,
      rateVersion: pricing.rateVersion, taxRateId: pricing.taxRateId,
    };
  });

export const verifyStoryConceptPayment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    orderId: z.string().min(4),
    paymentId: z.string().min(4),
    signature: z.string().min(8),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Creator or Studio account required");
    }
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


type StoryConceptProviderRefund = {
  id: string;
  payment_id: string;
  amount: number;
  status: string;
  notes?: Record<string, string>;
};

async function processStoryConceptRefundWebhook(opts: {
  refundId: string;
  paymentId: string;
  amountPaise: number;
  providerStatus: string;
}) {
  const sql = await getSql();
  const result = await sql.transaction(async (tx) => {
    const rows = await tx.query<{
      id: string; submission_id: string; payment_id: string; amount_paise: number; status: string;
    }>(
      "select id,submission_id,payment_id,amount_paise,status from public.bridge_story_concept_refunds where (provider_refund_id=$1 or (payment_id=$2 and amount_paise=$3)) and status in ('REQUESTED','PROCESSING') order by created_at desc limit 1 for update",
      [opts.refundId, opts.paymentId, opts.amountPaise],
    );
    const refund = rows[0];
    if (!refund) return null;
    if (Number(refund.amount_paise) !== opts.amountPaise || refund.payment_id !== opts.paymentId) {
      throw new Error("Story/Concept refund webhook amount or payment mismatch");
    }
    await tx.query(
      "update public.bridge_story_concept_refunds set provider_refund_id=$1,status='PROCESSED',provider_status=$2,processed_at=coalesce(processed_at,now()),updated_at=now() where id=$3",
      [opts.refundId, opts.providerStatus, refund.id],
    );
    const totals = await tx.query<{
      refunded: number; amount: number; user_id: string; title_id: string;
      subtotal_paise: number; tax_paise: number; service_code: string;
    }>(
      "select coalesce(sum(r.amount_paise) filter (where r.status='PROCESSED'),0)::bigint as refunded,p.amount_paise as amount,p.user_id,p.title_id,p.subtotal_paise,p.tax_paise,p.service_code from public.bridge_story_concept_refunds r join public.bridge_payments p on p.id=r.payment_id where r.payment_id=$1 group by p.amount_paise,p.user_id,p.title_id,p.subtotal_paise,p.tax_paise,p.service_code",
      [refund.payment_id],
    );
    const total = totals[0];
    if (!total) throw new Error("Story/Concept refund payment record missing");
    const fullyRefunded = Number(total.refunded) >= Number(total.amount);
    await tx.query(
      "update public.bridge_payments set refunded_amount_paise=$1,status=case when $2 then 'refunded' else status end where id=$3",
      [Number(total.refunded), fullyRefunded, refund.payment_id],
    );
    if (fullyRefunded) {
      await tx.query(
        "update public.bridge_story_concept_submissions set payment_status='REFUNDED',updated_at=now() where id=$1",
        [refund.submission_id],
      );
      if (Number(total.subtotal_paise) > 0) {
        await tx.query(
          "insert into public.bridge_financial_ledger(title_id,payment_id,service_code,entry_type,classification,amount_paise,currency,reference,metadata,idempotency_key,source_event_id) values($1,$2,$3,'REFUND','BILLABLE',$4,'INR','story_concept_submission_refund',$5::jsonb,$6,$7) on conflict(idempotency_key) do nothing",
          [total.title_id, refund.payment_id, total.service_code, Number(total.subtotal_paise), JSON.stringify({ submissionId: refund.submission_id, refundId: opts.refundId, component: "service_fee" }), `story-concept-refund-revenue:${refund.id}`, opts.refundId],
        );
      }
      if (Number(total.tax_paise) > 0) {
        await tx.query(
          "insert into public.bridge_financial_ledger(title_id,payment_id,service_code,entry_type,classification,amount_paise,currency,reference,metadata,idempotency_key,source_event_id) values($1,$2,$3,'REFUND','INTERNAL',$4,'INR','story_concept_submission_tax_refund',$5::jsonb,$6,$7) on conflict(idempotency_key) do nothing",
          [total.title_id, refund.payment_id, total.service_code, Number(total.tax_paise), JSON.stringify({ submissionId: refund.submission_id, refundId: opts.refundId, component: "tax" }), `story-concept-refund-tax:${refund.id}`, opts.refundId],
        );
      }
    }
    await tx.query(
      "insert into public.bridge_story_concept_review_events(submission_id,event_type,actor_user_id,payload) values($1,'REFUND_CONFIRMED','razorpay-webhook',$2::jsonb)",
      [refund.submission_id, JSON.stringify({ refundId: opts.refundId, amountPaise: opts.amountPaise, fullyRefunded })],
    );
    return { submissionId: refund.submission_id, paymentId: refund.payment_id, userId: total.user_id, fullyRefunded, refundedPaise: Number(total.refunded) };
  });
  if (result) {
    await writeAudit({
      actorUserId: "razorpay-webhook",
      action: "story_concept.refund_processed",
      entityType: "bridge_story_concept_submission",
      entityId: result.submissionId,
      metadata: { paymentId: result.paymentId, refundId: opts.refundId, fullyRefunded: result.fullyRefunded, refundedPaise: result.refundedPaise },
    });
    await queueStoryConceptNotification(
      sql,
      result.userId,
      `story-concept-refund:${opts.refundId}`,
      "Crayons Bridge Story & Concept refund update",
      result.fullyRefunded
        ? "Your Story / Concept submission refund has been processed. The submission payment status is now REFUNDED."
        : "A Story / Concept refund has been processed against your payment.",
    );
  }
  return result;
}

export const requestStoryConceptRefund = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8).max(80),
    idempotencyKey: z.string().min(8).max(80),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Creator or Studio account required");
    }
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Story/Concept submission not found");
    requireRazorpayKeys();
    const sql = await getSql();
    const concepts = await sql.query<{
      id: string; payment_status: string; review_status: string; review_started_at: Date | string | null;
      payment_id: string | null; amount_paise: number; provider_payment_id: string | null;
      refunded_amount_paise: number;
    }>(
      "select c.id,c.payment_status,c.review_status,c.review_started_at,p.id as payment_id,p.amount_paise,p.provider_payment_id,p.refunded_amount_paise from public.bridge_story_concept_submissions c join public.bridge_payments p on p.id=c.payment_id where c.title_id=$1 and p.purpose='story_concept_submission' and p.user_id=$2 order by p.created_at desc limit 1",
      [title.id, actor.userId],
    );
    const concept = concepts[0];
    if (!concept || concept.payment_status !== "PAID" || !concept.provider_payment_id) {
      throw new Error("A verified captured Story/Concept payment is required for a refund.");
    }
    if (concept.review_status !== "NOT_STARTED" || concept.review_started_at) {
      throw new Error("Refund is unavailable after review has started, subject to applicable law.");
    }
    const existing = await sql.query<{
      id: string; provider_refund_id: string | null; status: string; amount_paise: number;
    }>(
      "select id,provider_refund_id,status,amount_paise from public.bridge_story_concept_refunds where user_id=$1 and idempotency_key=$2 limit 1",
      [actor.userId, data.idempotencyKey],
    );
    if (existing[0]) {
      return { refundRequestId: existing[0].id, providerRefundId: existing[0].provider_refund_id, status: existing[0].status, amountPaise: Number(existing[0].amount_paise) };
    }
    const amountPaise = Number(concept.amount_paise) - Number(concept.refunded_amount_paise ?? 0);
    if (amountPaise <= 0) throw new Error("No refundable captured balance remains.");
    const reserved = await sql.transaction(async (tx) => {
      const locked = await tx.query<{ id: string }>(
        "update public.bridge_story_concept_submissions set refund_requested_at=now(),updated_at=now() where id=$1 and payment_status='PAID' and review_status='NOT_STARTED' and review_started_at is null and refund_requested_at is null returning id",
        [concept.id],
      );
      if (!locked[0]) throw new Error("Review or another refund request has already started; refund is not available.");
      const inserted = await tx.query<{ id: string }>(
        "insert into public.bridge_story_concept_refunds(submission_id,payment_id,user_id,amount_paise,idempotency_key,status) values($1,$2,$3,$4,$5,'REQUESTED') on conflict(user_id,idempotency_key) do nothing returning id",
        [concept.id, concept.payment_id, actor.userId, amountPaise, data.idempotencyKey],
      );
      if (!inserted[0]) throw new Error("Refund request already exists; retry with the same idempotency key.");
      await tx.query(
        "insert into public.bridge_story_concept_review_events(submission_id,event_type,actor_user_id,payload) values($1,'REFUND_REQUESTED',$2,$3::jsonb)",
        [concept.id, actor.userId, JSON.stringify({ amountPaise })],
      );
      return inserted[0];
    });
    try {
      const providerRefund = await razorpayFetch<StoryConceptProviderRefund>(
        "/payments/" + encodeURIComponent(concept.provider_payment_id) + "/refund",
        { method: "POST", body: JSON.stringify({ amount: amountPaise, notes: { purpose: "story_concept_submission", submissionId: concept.id, refundRequestId: reserved.id, idempotencyKey: data.idempotencyKey } }) },
      );
      if (providerRefund.payment_id !== concept.provider_payment_id || providerRefund.amount !== amountPaise) {
        throw new Error("Razorpay refund response did not match the requested payment and amount.");
      }
      const status = providerRefund.status === "processed" ? "PROCESSED" : providerRefund.status === "failed" ? "FAILED" : "PROCESSING";
      if (status === "PROCESSED") {
        await processStoryConceptRefundWebhook({ refundId: providerRefund.id, paymentId: providerRefund.payment_id, amountPaise: providerRefund.amount, providerStatus: providerRefund.status });
      } else {
        await sql.query(
          "update public.bridge_story_concept_refunds set provider_refund_id=$1,status=$2,provider_status=$3,updated_at=now() where id=$4",
          [providerRefund.id, status, providerRefund.status, reserved[0].id],
        );
      }
      if (status === "FAILED") {
        await sql.query(
          "update public.bridge_story_concept_submissions set refund_requested_at=null,updated_at=now() where id=$1 and payment_status='PAID'",
          [concept.id],
        );
        await sql.query(
          "insert into public.bridge_story_concept_review_events(submission_id,event_type,actor_user_id,payload) values($1,'REFUND_FAILED',$2,$3::jsonb)",
          [concept.id, actor.userId, JSON.stringify({ refundId: providerRefund.id, providerStatus: providerRefund.status })],
        );
      }
      await writeAudit({
        actorUserId: actor.userId,
        action: "story_concept.refund_requested",
        entityType: "bridge_story_concept_submission",
        entityId: concept.id,
        metadata: { refundRequestId: reserved[0].id, providerRefundId: providerRefund.id, amountPaise, status },
      });
      return { refundRequestId: reserved[0].id, providerRefundId: providerRefund.id, status, amountPaise };
    } catch (error) {
      // The provider may have accepted the refund even if the HTTP response was lost.
      // Keep the request PROCESSING and the review lock in place until Finance reconciles
      // the provider refund list; never risk issuing a second refund after an ambiguous timeout.
      await sql.query(
        "update public.bridge_story_concept_refunds set status='PROCESSING',failure_reason=$1,updated_at=now() where id=$2 and status='REQUESTED'",
        [(error instanceof Error ? error.message : "provider_refund_response_unknown").slice(0, 500), reserved.id],
      );
      throw error;
    }
  });


export const reconcileStoryConceptRefunds = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ limit: z.number().int().min(1).max(50).default(20) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.read");
    requireRazorpayKeys();
    const sql = await getSql();
    const rows = await sql.query<{
      id: string; submission_id: string; payment_id: string; amount_paise: number;
      provider_refund_id: string | null; provider_payment_id: string | null;
    }>(
      "select r.id,r.submission_id,r.payment_id,r.amount_paise,r.provider_refund_id,p.provider_payment_id from public.bridge_story_concept_refunds r join public.bridge_payments p on p.id=r.payment_id where r.status in ('REQUESTED','PROCESSING') and p.purpose='story_concept_submission' order by r.created_at asc limit $1",
      [data.limit],
    );
    let processed = 0;
    let failed = 0;
    let stillPending = 0;
    for (const row of rows) {
      if (!row.provider_payment_id) {
        stillPending += 1;
        continue;
      }
      let providerRefund: StoryConceptProviderRefund | undefined;
      if (row.provider_refund_id) {
        providerRefund = await razorpayFetch<StoryConceptProviderRefund>(
          "/refunds/" + encodeURIComponent(row.provider_refund_id),
        );
      } else {
        const listing = await razorpayFetch<{ items?: StoryConceptProviderRefund[] }>(
          "/payments/" + encodeURIComponent(row.provider_payment_id) + "/refunds",
        );
        providerRefund = (listing.items ?? []).find((item) => item.notes?.refundRequestId === row.id);
      }
      if (!providerRefund) {
        stillPending += 1;
        continue;
      }
      if (providerRefund.payment_id !== row.provider_payment_id || providerRefund.amount !== Number(row.amount_paise)) {
        throw new Error("Razorpay refund reconciliation mismatch; Finance review required.");
      }
      if (providerRefund.status === "processed") {
        await processStoryConceptRefundWebhook({
          refundId: providerRefund.id,
          paymentId: providerRefund.payment_id,
          amountPaise: providerRefund.amount,
          providerStatus: providerRefund.status,
        });
        processed += 1;
      } else if (providerRefund.status === "failed") {
        await sql.query(
          "update public.bridge_story_concept_refunds set provider_refund_id=$1,status='FAILED',provider_status=$2,updated_at=now() where id=$3 and status in ('REQUESTED','PROCESSING')",
          [providerRefund.id, providerRefund.status, row.id],
        );
        await sql.query(
          "update public.bridge_story_concept_submissions set refund_requested_at=null,updated_at=now() where id=$1 and payment_status='PAID'",
          [row.submission_id],
        );
        await sql.query(
          "insert into public.bridge_story_concept_review_events(submission_id,event_type,actor_user_id,payload) values($1,'REFUND_FAILED',$2,$3::jsonb)",
          [row.submission_id, actor.userId, JSON.stringify({ refundId: providerRefund.id, providerStatus: providerRefund.status })],
        );
        failed += 1;
      } else {
        await sql.query(
          "update public.bridge_story_concept_refunds set provider_refund_id=$1,status='PROCESSING',provider_status=$2,updated_at=now() where id=$3",
          [providerRefund.id, providerRefund.status, row.id],
        );
        stillPending += 1;
      }
    }
    await writeAudit({
      actorUserId: actor.userId,
      action: "story_concept.refunds_reconciled",
      entityType: "bridge_story_concept_refund",
      entityId: "batch",
      metadata: { checked: rows.length, processed, failed, stillPending },
    });
    return { checked: rows.length, processed, failed, stillPending };
  });
