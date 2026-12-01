import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { bridgeEnv } from "@/lib/bridge/env";
import { assertNotDevUser } from "@/lib/bridge/guards";

type RazorpayOrder = {
  id: string;
  amount: number;
  currency: string;
  status?: string;
  notes?: Record<string, string>;
};
type RazorpayPayment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  amount_refunded?: number;
  created_at: number;
  notes?: Record<string, string>;
};

function razorpayAuth() {
  const keyId = bridgeEnv.razorpayKeyId();
  const keySecret = bridgeEnv.razorpayKeySecret();
  if (!keyId || !keySecret) throw new Error("Razorpay is not configured");
  return { keyId, authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}` };
}

async function razorpayRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const { authorization } = razorpayAuth();
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) throw new Error("Razorpay request failed");
  return (await response.json()) as T;
}

/** Creates an order only for an active Bridge-authorized TVOD publication. No entitlement is created here. */
export const createLoopTvodRentalOrder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    loopTitleId: z.string().uuid(),
    idempotencyKey: z.string().min(12).max(80),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const sql = await getSql();
    const verified = await sql<{ email_confirmed_at: string | Date | null }>`
      select email_confirmed_at from auth.users where id=${context.userId}::uuid limit 1
    `;
    if (!verified[0]?.email_confirmed_at) throw new Error("Verified email is required for Loop checkout.");
    const titles = await sql<{
      id: string;
      title: string;
      tvod_rental_price: string | number;
    }>`
      select l.id, l.title, l.tvod_rental_price
      from public.loop_titles l
      join public.bridge_loop_publications p
        on p.loop_title_id=l.id and p.bridge_title_id=l.bridge_title_id
      where l.id=${data.loopTitleId}::uuid
        and l.status='approved' and l.listed is true and l.published is true
        and l.access_tier='TVOD'
        and p.authorization_status='authorized' and p.revoked_at is null
        and p.approved_at is not null and p.window_start <= now() and p.window_end > now()
        and 'WORLDWIDE'=any(p.territories) and 'TVOD'=any(p.exploitation_models)
      limit 1
    `;
    const title = titles[0];
    if (!title || Number(title.tvod_rental_price) <= 0) {
      throw new Error("This title is not currently authorized for TVOD rental.");
    }
    const amountPaise = Math.round(Number(title.tvod_rental_price) * 100);
    const existing = await sql<{
      id: string;
      razorpay_order_id: string | null;
      amount_paise: number;
      status: string;
    }>`
      select id, razorpay_order_id, amount_paise, status
      from public.loop_checkout_orders
      where user_id=${context.userId}::uuid and idempotency_key=${data.idempotencyKey}
      limit 1
    `;
    if (existing[0]) {
      if (existing[0].amount_paise !== amountPaise || !existing[0].razorpay_order_id || existing[0].status !== "created") {
        throw new Error("This checkout key is already in use or still being processed.");
      }
      return {
        orderId: existing[0].razorpay_order_id,
        amountPaise: existing[0].amount_paise,
        currency: "INR",
        keyId: razorpayAuth().keyId,
        title: title.title,
      };
    }
    const checkout = await sql<{ id: string }>`
      insert into public.loop_checkout_orders(user_id,title_id,idempotency_key,amount_paise,currency,status)
      values(${context.userId}::uuid,${title.id}::uuid,${data.idempotencyKey},${amountPaise},'INR','creating')
      on conflict(user_id,idempotency_key) do nothing
      returning id
    `;
    if (!checkout[0]) throw new Error("A checkout with this idempotency key is already being created.");
    try {
      const { keyId } = razorpayAuth();
      const order = await razorpayRequest<RazorpayOrder>("/orders", {
        method: "POST",
        body: JSON.stringify({
          amount: amountPaise,
          currency: "INR",
          receipt: checkout[0].id,
          notes: {
            planKey: "tvod_single_rental",
            accessType: "RENTAL",
            titleId: title.id,
            userId: context.userId,
            checkoutOrderId: checkout[0].id,
          },
        }),
      });
      if (order.amount !== amountPaise || order.currency !== "INR" || !order.id) {
        throw new Error("Razorpay returned an order with mismatched amount or currency.");
      }
      await sql`
        update public.loop_checkout_orders
        set razorpay_order_id=${order.id}, status='created', updated_at=now()
        where id=${checkout[0].id}::uuid and status='creating'
      `;
      return { orderId: order.id, amountPaise, currency: "INR", keyId, title: title.title };
    } catch (error) {
      await sql`
        update public.loop_checkout_orders set status='failed', updated_at=now()
        where id=${checkout[0].id}::uuid and status='creating'
      `;
      throw error;
    }
  });

async function recordReviewRequired(opts: {
  payment: RazorpayPayment;
  orderId: string;
  userId: string | null;
  titleId: string | null;
  reason: string;
}) {
  const sql = await getSql();
  await sql`
    insert into public.loop_payment_events(event_id,event_name,razorpay_payment_id,user_id,status,payload,processed_at)
    values(
      ${`tvod:${opts.payment.id}`},
      'tvod_capture_review_required',
      ${opts.payment.id},
      ${opts.userId}::uuid,
      'review_required',
      ${JSON.stringify({
        order_id: opts.orderId,
        title_id: opts.titleId,
        reason: opts.reason,
        amount: opts.payment.amount,
        currency: opts.payment.currency,
      })}::jsonb,
      now()
    )
    on conflict(event_id) do nothing
  `;
  await sql`
    update public.loop_checkout_orders
    set status='review_required', razorpay_payment_id=${opts.payment.id}, updated_at=now()
    where razorpay_order_id=${opts.orderId}
  `;
  return { entitled: false, reviewRequired: true, reason: opts.reason };
}

/** Called only after the outer Razorpay webhook signature has been verified. */
export async function fulfillLoopCapturedPayment(orderId: string, paymentId: string) {
  const payment = await razorpayRequest<RazorpayPayment>(`/payments/${encodeURIComponent(paymentId)}`);
  const order = await razorpayRequest<RazorpayOrder>(`/orders/${encodeURIComponent(orderId)}`);
  if (payment.status !== "captured" || !payment.captured || payment.order_id !== orderId ||
      order.id !== orderId || payment.amount !== order.amount || payment.currency !== "INR" || order.currency !== "INR") {
    throw new Error("Razorpay capture/order reconciliation failed.");
  }
  const notes = order.notes ?? payment.notes ?? {};
  const userId = notes.userId ?? null;
  const titleId = notes.titleId ?? null;
  if (notes.planKey !== "tvod_single_rental" || notes.accessType !== "RENTAL" ||
      !userId || !titleId || notes.checkoutOrderId === undefined) {
    return recordReviewRequired({ payment, orderId, userId, titleId, reason: "order_metadata_mismatch" });
  }
  const sql = await getSql();
  const existingEvent = await sql<{ status: string }>`
    select status from public.loop_payment_events
    where event_id=${`tvod:${paymentId}`} limit 1
  `;
  if (existingEvent[0]?.status === "processed") return { entitled: true, duplicate: true };
  if (existingEvent[0]?.status === "refunded") return { entitled: false, refunded: true };
  if (existingEvent[0]) return { entitled: false, reviewRequired: true, duplicate: true };
  const checkoutRows = await sql<{
    id: string;
    user_id: string;
    title_id: string;
    amount_paise: number;
    status: string;
  }>`
    select id,user_id,title_id,amount_paise,status
    from public.loop_checkout_orders
    where id=${notes.checkoutOrderId}::uuid and razorpay_order_id=${orderId}
    limit 1
  `;
  const checkout = checkoutRows[0];
  if (!checkout || checkout.user_id !== userId || checkout.title_id !== titleId ||
      checkout.amount_paise !== payment.amount || checkout.status !== "created") {
    return recordReviewRequired({ payment, orderId, userId, titleId, reason: "checkout_record_mismatch" });
  }
  const titleRows = await sql<{ tvod_rental_price: string | number; authorized: boolean }>`
    select l.tvod_rental_price,
      (l.status='approved' and l.listed and l.published and l.access_tier='TVOD'
       and p.authorization_status='authorized' and p.revoked_at is null and p.approved_at is not null
       and p.window_start <= now() and p.window_end > now()
       and 'WORLDWIDE'=any(p.territories) and 'TVOD'=any(p.exploitation_models)) as authorized
    from public.loop_titles l
    join public.bridge_loop_publications p on p.loop_title_id=l.id and p.bridge_title_id=l.bridge_title_id
    where l.id=${titleId}::uuid limit 1
  `;
  const title = titleRows[0];
  if (!title?.authorized || Math.round(Number(title.tvod_rental_price) * 100) !== payment.amount) {
    return recordReviewRequired({ payment, orderId, userId, titleId, reason: "title_or_price_no_longer_authorized" });
  }
  const purchasedAt = new Date(payment.created_at * 1000);
  const expiresAt = new Date(purchasedAt.getTime() + 48 * 60 * 60 * 1000);
  await sql`
    select public.loop_fulfill_captured_rental(
      ${paymentId},${orderId},${userId}::uuid,${titleId}::uuid,
      ${purchasedAt.toISOString()}::timestamptz,${expiresAt.toISOString()}::timestamptz
    )
  `;
  await sql`
    update public.loop_checkout_orders
    set status='captured', razorpay_payment_id=${paymentId}, updated_at=now()
    where id=${checkout.id}::uuid
  `;
  return { entitled: true, duplicate: false, expiresAt: expiresAt.toISOString() };
}

/** Called only for a Razorpay refund.processed event after webhook signature validation. */
export async function revokeLoopRefundedPayment(paymentId: string, refundId: string) {
  const payment = await razorpayRequest<RazorpayPayment>(`/payments/${encodeURIComponent(paymentId)}`);
  const sql = await getSql();
  if ((payment.amount_refunded ?? 0) < payment.amount) {
    await sql`
      insert into public.loop_payment_events(event_id,event_name,razorpay_payment_id,status,payload,processed_at)
      values(
        ${`refund:${refundId}`},
        'tvod_partial_refund',
        ${paymentId},
        'partial_refund',
        ${JSON.stringify({ refund_id: refundId, amount_refunded: payment.amount_refunded ?? 0, payment_amount: payment.amount, currency: payment.currency })}::jsonb,
        now()
      )
      on conflict(event_id) do nothing
    `;
    return { refunded: false, partialRefund: true, entitlementRevoked: false };
  }
  await sql`select public.loop_refund_captured_rental(${paymentId},${refundId})`;
  await sql`
    update public.loop_checkout_orders
    set status='refunded', updated_at=now()
    where razorpay_payment_id=${paymentId}
  `;
  return { refunded: true, entitlementRevoked: true };
}
