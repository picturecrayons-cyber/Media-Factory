import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { reconcileProcessedRefunds } from "./refund-logic.ts";

const encoder = new TextEncoder();

async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function safeEqualHex(a: string, b: string) {
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b) || a.length !== b.length) return false;
  let mismatch = 0;
  for (let index = 0; index < a.length; index += 1) mismatch |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return mismatch === 0;
}

async function sha256(raw: string) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(raw));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function eventId(payload: any, raw: string) {
  const event = String(payload?.event ?? "unknown");
  const payment = payload?.payload?.payment?.entity;
  const order = payload?.payload?.order?.entity;
  const refund = payload?.payload?.refund?.entity;
  const subscription = payload?.payload?.subscription?.entity;
  // Refunds are keyed by refund ID: one payment may legitimately have multiple refunds.
  if (event.startsWith("refund.") && refund?.id) return `${event}:${refund.id}`;
  return (payment?.id && `${event}:${payment.id}`)
    || (order?.id && `${event}:${order.id}`)
    || (refund?.id && `${event}:${refund.id}`)
    || (subscription?.id && `${event}:${subscription.id}`)
    || `${event}:${await sha256(raw)}`;
}

function detectSurface(payload: any) {
  const payment = payload?.payload?.payment?.entity;
  const order = payload?.payload?.order?.entity;
  const notes = { ...(order?.notes ?? {}), ...(payment?.notes ?? {}) };
  const explicit = String(notes.surface ?? notes.product ?? notes.app ?? notes.source ?? "").toLowerCase();
  if (explicit.includes("loop") || notes.planKey || notes.accessType) return "loop";
  if (explicit.includes("streamvista") || explicit.includes("studio") || notes.context === "inaugural_founder_activation") return "streamvista";
  if (explicit.includes("bridge") || notes.titleId) return "bridge";
  return "unknown";
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

async function razorpayGet(path: string) {
  const keyId = Deno.env.get("RAZORPAY_KEY_ID") ?? "";
  const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET") ?? "";
  if (!keyId || !keySecret) throw new Error("Razorpay API credentials are not configured");
  const auth = btoa(`${keyId}:${keySecret}`);
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
  });
  if (!response.ok) throw new Error("Razorpay resource lookup failed");
  return await response.json();
}

async function failEvent(supabase: any, id: string, message: string) {
  console.error(message);
  await supabase.from("bridge_webhook_events")
    .update({ status: "failed", processing_token: null, processing_started_at: null })
    .eq("event_id", id);
  return new Response(message, { status: 503 });
}

async function queueRefundNotification(
  supabase: any,
  userId: string,
  refundId: string,
  paymentId: string,
  notice: "requested" | "failed" | "partial" | "processed",
) {
  const { data: authUser, error: userError } = await supabase.auth.admin.getUserById(userId);
  if (userError) throw new Error("Loop refund recipient lookup failed");
  const confirmedUser = authUser?.user;
  const recipient = confirmedUser?.email_confirmed_at ? confirmedUser.email : null;
  if (!recipient) return;

  const subjectByNotice = {
    requested: "Your Crayons Loop rental refund was requested",
    failed: "Your Crayons Loop rental refund could not be processed",
    partial: "Your Crayons Loop rental partial refund was processed",
    processed: "Your Crayons Loop rental refund has been processed",
  };
  const textByNotice = {
    requested: `A refund has been requested for your Crayons Loop rental. Razorpay reference: ${refundId}. Payment reference: ${paymentId}. This is not confirmation that money has been returned; rental access remains unchanged until Razorpay confirms a processed refund. For help, contact abijithasokan@crayonspictures.com.`,
    failed: `Razorpay could not process the refund for your Crayons Loop rental. Refund reference: ${refundId}. Payment reference: ${paymentId}. Your rental access has not been revoked by this failed refund. For help, contact abijithasokan@crayonspictures.com.`,
    partial: `A partial refund for your Crayons Loop rental has been processed by Razorpay. Refund reference: ${refundId}. Payment reference: ${paymentId}. Rental access remains active because the payment has not been fully refunded. For help, contact abijithasokan@crayonspictures.com.`,
    processed: `Your refund for the Crayons Loop rental has been processed by Razorpay. Refund reference: ${refundId}. Payment reference: ${paymentId}. Rental access has been disabled. For help, contact abijithasokan@crayonspictures.com.`,
  };
  const textBody = textByNotice[notice];
  const htmlBody = `<p>${escapeHtml(textBody)}</p><p>Support: <a href="mailto:abijithasokan@crayonspictures.com">abijithasokan@crayonspictures.com</a></p>`;
  const eventKey = notice === "processed"
    ? `loop-refund:${refundId}`
    : `loop-refund:${refundId}:${notice}`;
  const { error: mailQueueError } = await supabase.from("bridge_notification_outbox").upsert({
    event_key: eventKey,
    recipient_email: recipient,
    subject: subjectByNotice[notice],
    text_body: textBody,
    html_body: htmlBody,
  }, { onConflict: "event_key", ignoreDuplicates: true });
  if (mailQueueError) throw new Error("Loop refund Hostinger mail queue write failed");

  const mailEndpoint = Deno.env.get("LOOP_REFUND_MAIL_ENDPOINT") ?? "";
  const mailSecret = Deno.env.get("LOOP_REFUND_MAIL_SECRET") ?? "";
  if (!mailEndpoint || !mailSecret) {
    console.warn("Loop refund notification remains queued; mail dispatch endpoint is not configured");
    return;
  }
  let endpoint: URL;
  try { endpoint = new URL(mailEndpoint); } catch {
    throw new Error("Loop refund mail endpoint is invalid");
  }
  if (endpoint.protocol !== "https:") throw new Error("Loop refund mail endpoint must use HTTPS");
  const mailResponse = await fetch(endpoint.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${mailSecret}` },
    body: JSON.stringify({ eventKey }),
  });
  if (!mailResponse.ok) throw new Error("Loop refund Hostinger mail dispatch failed");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  const raw = await req.text();
  const signature = req.headers.get("x-razorpay-signature") ?? "";
  const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? "";
  if (!webhookSecret || !supabaseUrl || !serviceRole) return new Response("Webhook not configured", { status: 503 });

  const expected = await hmacHex(webhookSecret, raw);
  if (!safeEqualHex(expected, signature)) return new Response("Invalid signature", { status: 401 });

  let payload: any;
  try { payload = JSON.parse(raw); } catch { return new Response("Invalid JSON", { status: 400 }); }

  const hash = await sha256(raw);
  const id = await eventId(payload, raw);
  const eventName = String(payload?.event ?? "unknown");
  let surface = detectSurface(payload);
  const supabase = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false } });

  const { error: insertError } = await supabase.from("bridge_webhook_events").insert({
    event_id: id, event_name: eventName, payload_hash: hash, status: "received", attempts: 0,
  });
  if (insertError && String(insertError.code) !== "23505") return new Response("Persistence failure", { status: 503 });

  const { data: existing, error: readError } = await supabase.from("bridge_webhook_events")
    .select("status,payload_hash,processing_token,processing_started_at,attempts")
    .eq("event_id", id).maybeSingle();
  if (readError || !existing) return new Response("Persistence failure", { status: 503 });
  if (existing.payload_hash !== hash) return new Response("Event collision", { status: 409 });
  if (existing.status === "processed") return Response.json({ ok: true, duplicate: true });

  const staleBefore = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const token = crypto.randomUUID();
  const { data: claimed, error: claimError } = await supabase.from("bridge_webhook_events")
    .update({
      status: "processing", processing_started_at: new Date().toISOString(),
      processing_token: token, attempts: Number(existing.attempts ?? 0) + 1,
    })
    .eq("event_id", id).eq("payload_hash", hash).neq("status", "processed")
    .or(`processing_token.is.null,processing_started_at.lt.${staleBefore}`)
    .select("event_id").maybeSingle();
  if (claimError) return new Response("Persistence failure", { status: 503 });
  if (!claimed) return Response.json({ ok: true, duplicate: true, in_progress: true });

  try {
    if (eventName === "refund.processed") {
      const refund = payload?.payload?.refund?.entity;
      const paymentId = String(refund?.payment_id ?? "");
      const refundId = String(refund?.id ?? "");
      if (!paymentId.startsWith("pay_") || !refundId.startsWith("rfnd_")) {
        return await failEvent(supabase, id, "Processed refund is missing Razorpay identifiers");
      }
      if (String(refund?.status ?? "").toLowerCase() !== "processed") {
        return await failEvent(supabase, id, "Razorpay refund is not processed");
      }

      const payment: any = await razorpayGet(`/payments/${encodeURIComponent(paymentId)}`);
      const orderId = String(payment?.order_id ?? "");
      if (!orderId || !Number.isSafeInteger(Number(payment?.amount)) ||
          String(payment?.currency ?? "").toUpperCase() !== "INR") {
        return await failEvent(supabase, id, "Refund payment identity or currency is invalid");
      }

      const { data: loopOrder, error: orderLookupError } = await supabase.from("loop_tvod_orders")
        .select("id,razorpay_order_id,user_id,title_id,amount_paise,currency,status,razorpay_payment_id")
        .eq("razorpay_order_id", orderId).maybeSingle();
      if (orderLookupError) return await failEvent(supabase, id, "Loop refund order lookup failed");
      if (!loopOrder) {
        const { data: bridgePayment, error: bridgeLookupError } = await supabase.from("bridge_payments")
          .select("id").eq("provider_payment_id", paymentId).maybeSingle();
        if (bridgeLookupError) return await failEvent(supabase, id, "Bridge refund routing lookup failed");
        if (bridgePayment) return await failEvent(supabase, id, "Bridge refund requires separate Bridge refund handling");
        return await failEvent(supabase, id, "Refund does not match a persisted Loop TVOD order");
      }
      if (loopOrder.razorpay_payment_id && loopOrder.razorpay_payment_id !== paymentId) {
        return await failEvent(supabase, id, "Loop order is linked to another Razorpay payment");
      }
      if (Number(payment.amount) !== Number(loopOrder.amount_paise) ||
          Number(refund.amount) <= 0 || Number(refund.amount) > Number(payment.amount) ||
          (String(payment.status ?? "").toLowerCase() !== "refunded" && String(payment.status ?? "").toLowerCase() !== "captured") ||
          String(refund.currency ?? payment.currency ?? "").toUpperCase() !== "INR" ||
          String(loopOrder.currency ?? "").toUpperCase() !== "INR") {
        return await failEvent(supabase, id, "Refund amount or currency does not match the Loop order");
      }

      // Reconcile all processed refunds so several partial refunds cannot be mistaken
      // for a full refund. Access is revoked only when the cumulative amount equals
      // the original captured payment amount.
      // Razorpay caps each refund-list response at 100 rows. Page through the
      // complete history so an older partial refund cannot be omitted from the
      // cumulative total and incorrectly treated as a full refund.
      const refundItems: any[] = [];
      let refundSkip = 0;
      let refundsComplete = false;
      for (let page = 0; page < 100; page += 1) {
        const refundsResponse: any = await razorpayGet(
          `/payments/${encodeURIComponent(paymentId)}/refunds?count=100&skip=${refundSkip}`,
        );
        if (!Array.isArray(refundsResponse?.items)) {
          return await failEvent(supabase, id, "Razorpay refund history response is invalid");
        }
        refundItems.push(...refundsResponse.items);
        if (refundsResponse.items.length < 100) {
          refundsComplete = true;
          break;
        }
        refundSkip += refundsResponse.items.length;
      }
      if (!refundsComplete) {
        return await failEvent(supabase, id, "Razorpay refund history exceeds the reconciliation safety limit");
      }
      const refundReconciliation = reconcileProcessedRefunds(refundItems, refundId, Number(refund.amount), Number(payment.amount));
      if (!refundReconciliation.valid) {
        return await failEvent(supabase, id, `Razorpay refund reconciliation failed: ${refundReconciliation.reason ?? "invalid"}`);
      }
      const processedRefundTotal = refundReconciliation.processedTotal;

      const refundAudit = {
        refund_id: refundId,
        order_id: orderId,
        amount_paise: Number(refund.amount),
        cumulative_refunded_paise: processedRefundTotal,
        original_amount_paise: Number(payment.amount),
        currency: "INR",
        status: "processed",
      };
      if (!refundReconciliation.fullyRefunded) {
        const { error: partialAuditError } = await supabase.from("loop_payment_events").upsert({
          event_id: `refund:${refundId}`,
          event_name: "tvod_partial_refund_processed",
          razorpay_payment_id: paymentId,
          user_id: loopOrder.user_id,
          status: "processed",
          payload: refundAudit,
          processed_at: new Date().toISOString(),
        }, { onConflict: "event_id", ignoreDuplicates: true });
        if (partialAuditError) return await failEvent(supabase, id, "Loop partial-refund audit write failed");
        try {
          await queueRefundNotification(supabase, loopOrder.user_id, refundId, paymentId, "partial");
        } catch (error) {
          return await failEvent(supabase, id, error instanceof Error ? error.message : "Loop partial-refund notification failed");
        }
      } else {
        const { data: priorPaymentEvent, error: priorPaymentEventError } = await supabase.from("loop_payment_events")
          .select("status,user_id,event_name").eq("event_id", `tvod:${paymentId}`).maybeSingle();
        if (priorPaymentEventError) return await failEvent(supabase, id, "Loop refund idempotency lookup failed");
        // The refund RPC's refund-before-capture tombstone has no title/user identity.
        // Skip re-entering it on retry; the unique tombstone already blocks delayed capture.
        if (String(priorPaymentEvent?.status ?? "").toLowerCase() !== "refunded") {
          const { error: refundError } = await supabase.rpc("loop_refund_captured_rental", {
            p_payment_id: paymentId,
            p_refund_id: refundId,
          });
          if (refundError) return await failEvent(supabase, id, "Loop rental refund gate rejected processed refund");
        }

        const { data: updatedOrder, error: updateOrderError } = await supabase.from("loop_tvod_orders")
          .update({ status: "refunded", razorpay_payment_id: paymentId })
          .eq("id", loopOrder.id).select("id").maybeSingle();
        if (updateOrderError || !updatedOrder) {
          return await failEvent(supabase, id, "Loop TVOD order refund status update failed");
        }

        const { error: refundAuditError } = await supabase.from("loop_payment_events").upsert({
          event_id: `refund:${refundId}`,
          event_name: "tvod_refund_processed",
          razorpay_payment_id: paymentId,
          user_id: loopOrder.user_id,
          status: "processed",
          payload: refundAudit,
          processed_at: new Date().toISOString(),
        }, { onConflict: "event_id", ignoreDuplicates: true });
        if (refundAuditError) return await failEvent(supabase, id, "Loop refund audit write failed");

        try {
          await queueRefundNotification(supabase, loopOrder.user_id, refundId, paymentId, "processed");
        } catch (error) {
          return await failEvent(supabase, id, error instanceof Error ? error.message : "Loop refund notification failed");
        }
      }
    } else if (eventName === "refund.created" || eventName === "refund.failed") {
      // Notify only a verified Loop TVOD customer. These lifecycle events never
      // revoke access; only a fully reconciled refund.processed event can do so.
      const refund = payload?.payload?.refund?.entity;
      const paymentId = String(refund?.payment_id ?? "");
      const refundId = String(refund?.id ?? "");
      if (!paymentId.startsWith("pay_") || !refundId.startsWith("rfnd_")) {
        return await failEvent(supabase, id, "Refund lifecycle event is missing Razorpay identifiers");
      }
      const [payment, currentRefund]: any[] = await Promise.all([
        razorpayGet("/payments/" + encodeURIComponent(paymentId)),
        razorpayGet("/refunds/" + encodeURIComponent(refundId)),
      ]);
      const orderId = String(payment?.order_id ?? "");
      if (!orderId || !Number.isSafeInteger(Number(payment?.amount)) ||
          String(payment?.currency ?? "").toUpperCase() !== "INR" ||
          String(currentRefund?.payment_id ?? "") !== paymentId ||
          Number(currentRefund?.amount) !== Number(refund?.amount) ||
          Number(currentRefund?.amount) <= 0 || Number(currentRefund?.amount) > Number(payment.amount) ||
          String(currentRefund?.currency ?? refund?.currency ?? payment.currency ?? "").toUpperCase() !== "INR") {
        return await failEvent(supabase, id, "Refund lifecycle payment/refund amount or currency is invalid");
      }
      const { data: loopOrder, error: orderError } = await supabase.from("loop_tvod_orders")
        .select("id,user_id,amount_paise,currency,razorpay_payment_id")
        .eq("razorpay_order_id", orderId).maybeSingle();
      if (orderError) return await failEvent(supabase, id, "Loop refund lifecycle order lookup failed");
      if (loopOrder) {
        if ((loopOrder.razorpay_payment_id && loopOrder.razorpay_payment_id !== paymentId) ||
            Number(loopOrder.amount_paise) !== Number(payment.amount) ||
            String(loopOrder.currency ?? "").toUpperCase() !== "INR") {
          return await failEvent(supabase, id, "Refund lifecycle payment does not match the Loop order");
        }
        const actualRefundStatus = String(currentRefund?.status ?? "").toLowerCase();
        const validLifecycleStatus = eventName === "refund.created"
          ? ["created", "pending"].includes(actualRefundStatus)
          : actualRefundStatus === "failed";
        // Webhook delivery can be out of order. Do not send a stale request/failure
        // notice when the live Razorpay refund has already moved to another state.
        if (validLifecycleStatus) {
          try {
            await queueRefundNotification(
              supabase, loopOrder.user_id, refundId, paymentId,
              eventName === "refund.created" ? "requested" : "failed",
            );
          } catch (error) {
            return await failEvent(supabase, id, error instanceof Error ? error.message : "Loop refund lifecycle notification failed");
          }
        }
      }
      // Non-Loop refunds are acknowledged without entering the Loop state machine.
    } else if (eventName === "payment.captured") {
      const payment = payload?.payload?.payment?.entity;
      if (!payment?.order_id || !payment?.id) return await failEvent(supabase, id, "Capture missing payment identifiers");
      if (String(payment.status ?? "").toLowerCase() !== "captured") {
        return await failEvent(supabase, id, "Razorpay payment is not captured");
      }

      const { data: localPayment, error: lookupError } = await supabase.from("bridge_payments")
        .select("id,user_id,title_id,purpose,provider,provider_order_id,provider_payment_id,package_id,amount_paise,currency,status")
        .eq("provider_order_id", payment.order_id).maybeSingle();
      if (lookupError) return await failEvent(supabase, id, "Bridge payment lookup failed");
      if (localPayment) surface = "bridge";

      let loopOrder: any = null;
      if (!localPayment && surface !== "bridge") {
        const { data, error } = await supabase.from("loop_tvod_orders")
          .select("id,razorpay_order_id,user_id,title_id,amount_paise,currency,status,razorpay_payment_id")
          .eq("razorpay_order_id", payment.order_id).maybeSingle();
        if (error) return await failEvent(supabase, id, "Loop TVOD order lookup failed");
        loopOrder = data;
        if (loopOrder) surface = "loop";
      }

      if (surface === "bridge") {
        if (!localPayment) return await failEvent(supabase, id, "Bridge order not persisted yet");
        if (localPayment.provider !== "razorpay") return await failEvent(supabase, id, "Bridge payment provider mismatch");
        if (localPayment.provider_payment_id && localPayment.provider_payment_id !== payment.id) {
          return await failEvent(supabase, id, "Bridge order is linked to another payment");
        }

        const providerAmount = Number(payment.amount);
        const providerCurrency = String(payment.currency ?? "").toUpperCase();
        if (!Number.isSafeInteger(providerAmount) || providerAmount !== Number(localPayment.amount_paise)) {
          return await failEvent(supabase, id, "Payment amount mismatch");
        }
        if (providerCurrency !== String(localPayment.currency ?? "").toUpperCase()) {
          return await failEvent(supabase, id, "Payment currency mismatch");
        }

        // Other Bridge purposes may record a captured service payment, but cannot grant a title licence.
        if (localPayment.purpose !== "title_license") {
          const { error } = await supabase.from("bridge_payments").update({
            status: "captured", provider_payment_id: payment.id, verified_at: new Date().toISOString(),
          }).eq("id", localPayment.id);
          if (error) return await failEvent(supabase, id, "Bridge service payment capture record failed");
        } else {
          if (!localPayment.title_id) return await failEvent(supabase, id, "Bridge license order has no title");
          if (localPayment.currency !== "INR") return await failEvent(supabase, id, "Bridge license payment currency must be INR");

          if (localPayment.status !== "captured") {
            const { error: gateError } = await supabase.rpc("bridge_assert_buyer_publishable", {
              p_title_id: localPayment.title_id,
            });
            if (gateError) return await failEvent(supabase, id, "Buyer publication gate rejected captured payment");
          }

          let packageRecord: any = null;
          if (localPayment.package_id) {
            const { data, error } = await supabase.from("bridge_license_packages")
              .select("id,title_id,status,buyer_user_id")
              .eq("id", localPayment.package_id)
              .eq("title_id", localPayment.title_id)
              .maybeSingle();
            if (error || !data) return await failEvent(supabase, id, "Language licence package lookup failed");
            if (!["IN_NEGOTIATION", "LICENSED"].includes(data.status)) {
              return await failEvent(supabase, id, "Language licence package is not in active negotiation");
            }
            if (data.buyer_user_id && data.buyer_user_id !== localPayment.user_id) {
              return await failEvent(supabase, id, "Language licence package belongs to another buyer");
            }
            packageRecord = data;
          }

          const now = new Date().toISOString();
          const { data: updated, error: updateError } = await supabase.from("bridge_payments")
            .update({ status: "captured", provider_payment_id: payment.id, verified_at: now })
            .eq("id", localPayment.id).select("id").maybeSingle();
          if (updateError || !updated) return await failEvent(supabase, id, "Bridge payment update failed");

          if (packageRecord) {
            const { error: entitlementError } = await supabase.from("bridge_package_entitlements").upsert({
              package_id: packageRecord.id,
              title_id: localPayment.title_id,
              buyer_user_id: localPayment.user_id,
              payment_id: localPayment.id,
            }, { onConflict: "package_id,buyer_user_id", ignoreDuplicates: true });
            if (entitlementError) return await failEvent(supabase, id, "Bridge language package entitlement grant failed");

            const { error: packageUpdateError } = await supabase.from("bridge_license_packages").update({
              status: "LICENSED", buyer_user_id: localPayment.user_id, payment_id: localPayment.id, updated_at: now,
            }).eq("id", packageRecord.id);
            if (packageUpdateError) return await failEvent(supabase, id, "Bridge language package status update failed");
          } else {
            const { error: entitlementError } = await supabase.from("bridge_entitlements").upsert({
              user_id: localPayment.user_id, title_id: localPayment.title_id,
              payment_id: localPayment.id, access_type: "license",
            }, { onConflict: "user_id,title_id,access_type", ignoreDuplicates: true });
            if (entitlementError) return await failEvent(supabase, id, "Bridge entitlement grant failed");

            const { data: title, error: titleError } = await supabase.from("bridge_titles")
              .select("status").eq("id", localPayment.title_id).maybeSingle();
            if (titleError) return await failEvent(supabase, id, "Bridge title lookup failed");
            if (title && (title.status === "LIVE_FOR_BUYERS" || title.status === "IN_NEGOTIATION")) {
              const { error: transitionError } = await supabase.from("bridge_titles")
                .update({ status: "LICENSED", updated_at: now }).eq("id", localPayment.title_id);
              if (transitionError) return await failEvent(supabase, id, "Bridge title transition failed");
              const { error: eventError } = await supabase.from("bridge_title_events").insert({
                title_id: localPayment.title_id, from_status: title.status, to_status: "LICENSED",
                actor_user_id: localPayment.user_id, note: "razorpay captured webhook",
              });
              if (eventError) return await failEvent(supabase, id, "Bridge title event failed");
            }
          }

          const { error: auditError } = await supabase.from("bridge_audit_logs").insert({
            actor_user_id: localPayment.user_id,
            action: packageRecord ? "licensing.language_package_licensed" : "payment.captured",
            entity_type: packageRecord ? "bridge_license_package" : "bridge_payment",
            entity_id: packageRecord?.id ?? localPayment.id,
            metadata: { titleId: localPayment.title_id, paymentId: localPayment.id, source: "razorpay-webhook" },
          });
          if (auditError) return await failEvent(supabase, id, "Bridge audit write failed");

          const { data: profile } = await supabase.from("bridge_profiles")
            .select("email,email_verified").eq("user_id", localPayment.user_id).maybeSingle();
          if (profile?.email && profile.email_verified) {
            const { data: title } = await supabase.from("bridge_titles")
              .select("name").eq("id", localPayment.title_id).maybeSingle();
            const titleName = String(title?.name ?? "your licensed title");
            const subject = `Crayons Bridge licence payment confirmed: ${titleName}`;
            const { error: mailQueueError } = await supabase.from("bridge_notification_outbox").upsert({
              event_key: `bridge-license:${localPayment.id}`,
              recipient_email: profile.email,
              subject,
              text_body: `Payment received and licence entitlement recorded for ${titleName}. Payment reference: ${localPayment.id}. Open https://www.crayonspictures.in/buyer`,
              html_body: `<p>Payment received and licence entitlement recorded for <strong>${escapeHtml(titleName)}</strong>.</p><p>Payment reference: ${escapeHtml(localPayment.id)}</p><p><a href="https://www.crayonspictures.in/buyer">Open Bridge buyer workspace</a></p>`,
            }, { onConflict: "event_key", ignoreDuplicates: true });
            if (mailQueueError) return await failEvent(supabase, id, "Bridge licence email queue write failed");
          }
        }
      } else if (surface === "loop") {
        if (!loopOrder) return await failEvent(supabase, id, "Loop TVOD order not persisted yet");
        if (String(loopOrder.status ?? "").toLowerCase() === "refunded") {
          return await failEvent(supabase, id, "Refunded Loop order cannot grant a rental");
        }
        if (loopOrder.razorpay_payment_id && loopOrder.razorpay_payment_id !== payment.id) {
          return await failEvent(supabase, id, "Loop order is linked to another payment");
        }

        const providerAmount = Number(payment.amount);
        const providerCurrency = String(payment.currency ?? "").toUpperCase();
        if (!Number.isSafeInteger(providerAmount) || providerAmount !== Number(loopOrder.amount_paise)) {
          return await failEvent(supabase, id, "Loop payment amount mismatch");
        }
        if (providerCurrency !== "INR" || providerCurrency !== String(loopOrder.currency ?? "").toUpperCase()) {
          return await failEvent(supabase, id, "Loop payment currency mismatch");
        }

        const providerCreatedAt = Number(payment.created_at);
        const purchasedAt = Number.isFinite(providerCreatedAt) && providerCreatedAt > 0
          ? new Date(providerCreatedAt * 1000).toISOString()
          : new Date().toISOString();
        const expiresAt = new Date(Date.parse(purchasedAt) + 48 * 60 * 60 * 1000).toISOString();

        const { error: fulfillmentError } = await supabase.rpc("loop_fulfill_captured_rental", {
          p_payment_id: payment.id,
          p_order_id: payment.order_id,
          p_user_id: loopOrder.user_id,
          p_title_id: loopOrder.title_id,
          p_purchased_at: purchasedAt,
          p_expires_at: expiresAt,
        });
        if (fulfillmentError) return await failEvent(supabase, id, "Loop rental fulfillment gate rejected captured payment");

        const { data: updatedOrder, error: orderUpdateError } = await supabase.from("loop_tvod_orders")
          .update({ status: "captured", razorpay_payment_id: payment.id, captured_at: purchasedAt })
          .eq("id", loopOrder.id).select("id").maybeSingle();
        if (orderUpdateError || !updatedOrder) {
          return await failEvent(supabase, id, "Loop TVOD order capture record failed");
        }
      }
    }

    const { error: doneError } = await supabase.from("bridge_webhook_events").update({
      status: "processed", processed_at: new Date().toISOString(),
      processing_token: null, processing_started_at: null,
    }).eq("event_id", id).eq("processing_token", token);
    if (doneError) return new Response("Persistence failure", { status: 503 });
    return Response.json({ ok: true, event: eventName, surface });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected webhook failure";
    return await failEvent(supabase, id, message);
  }
});
