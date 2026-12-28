import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "./env";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

type StorageOwner = {
  ownerType: "CREATOR" | "STUDIO";
  ownerUserId: string | null;
  organizationId: string | null;
};

function resolveStorageOwner(actor: Awaited<ReturnType<typeof requireVerifiedActor>>): StorageOwner {
  if (!actor.emailVerified || actor.internalRole) throw new Error("Verified Creator or Studio account required");
  if (actor.accountType === "independent_creator") {
    return { ownerType: "CREATOR", ownerUserId: actor.userId, organizationId: null };
  }
  if (actor.accountType === "studio" && actor.organizationId) {
    return { ownerType: "STUDIO", ownerUserId: null, organizationId: actor.organizationId };
  }
  throw new Error("A verified Creator or active Studio workspace is required");
}

async function razorpayStorageFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const keyId = bridgeEnv.razorpayKeyId();
  const keySecret = bridgeEnv.razorpayKeySecret();
  if (!keyId || !keySecret) throw new Error("Razorpay is not configured");
  const auth = Buffer.from(keyId + ":" + keySecret).toString("base64");
  const response = await fetch("https://api.razorpay.com/v1" + path, {
    ...init,
    headers: {
      Authorization: "Basic " + auth,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) throw new Error("Razorpay request failed");
  return (await response.json()) as T;
}

const checkoutInput = z.object({
  planId: z.string().uuid(),
  idempotencyKey: z.string().min(16).max(100).regex(/^[A-Za-z0-9._:-]+$/),
});

export const createStoragePlanCheckout = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(checkoutInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const owner = resolveStorageOwner(actor);
    const sql = await getSql();
    if (owner.ownerType === "STUDIO") {
      const ownerMembership = await sql<{ allowed: boolean }>`
        select exists (
          select 1 from bridge_organization_memberships
           where organization_id = ${owner.organizationId}::uuid
             and user_id = ${actor.userId}
             and membership_role = 'owner'
             and status = 'active'
        ) as allowed
      `;
      if (!ownerMembership[0]?.allowed) throw new Error("Only an active Studio owner can purchase workspace storage");
    }
    const keyId = bridgeEnv.razorpayKeyId();
    if (!keyId) throw new Error("Razorpay is not configured");

    const plans = await sql<{
      id: string; plan_code: string; version: number; account_type: string;
      included_bytes: number; billing_period: "MONTH" | "YEAR" | "ONE_TIME";
      price_paise: number; currency: string; status: string;
      economics_verified_at: string | null; economics_snapshot: Record<string, unknown>;
    }>`
      select id,plan_code,version,account_type,included_bytes,billing_period,
             price_paise,currency,status,economics_verified_at,economics_snapshot
        from bridge_storage_plans
       where id = ${data.planId}
         and (effective_from is null or effective_from <= now())
         and (effective_to is null or effective_to > now())
       limit 1
    `;
    const plan = plans[0];
    const expectedAccountType = owner.ownerType === "CREATOR" ? "independent_creator" : "studio";
    if (!plan || plan.status !== "ACTIVE" || plan.account_type !== expectedAccountType) {
      throw new Error("Storage plan is not available for this account");
    }
    const economics = plan.economics_snapshot ?? {};
    if (
      !plan.economics_verified_at ||
      economics.minimumMarginGatePassed !== true ||
      economics.stressCaseVerified !== true ||
      Number(economics.contributionMarginPaise ?? 0) <= 0 ||
      !Number.isSafeInteger(Number(plan.price_paise)) ||
      Number(plan.price_paise) <= 0 ||
      plan.currency !== "INR"
    ) {
      throw new Error("Storage plan economics are not verified; checkout is blocked");
    }

    await sql`
      update bridge_storage_entitlements
         set status = 'EXPIRED', updated_at = now()
       where owner_type = ${owner.ownerType}
         and owner_user_id is not distinct from ${owner.ownerUserId}
         and organization_id is not distinct from ${owner.organizationId}::uuid
         and status = 'ACTIVE'
         and ends_at is not null and ends_at <= now()
    `;
    const active = await sql<{ id: string }>`
      select id from bridge_storage_entitlements
       where owner_type = ${owner.ownerType}
         and owner_user_id is not distinct from ${owner.ownerUserId}
         and organization_id is not distinct from ${owner.organizationId}::uuid
         and status = 'ACTIVE'
         and (ends_at is null or ends_at > now())
       limit 1
    `;
    if (active[0]) throw new Error("An active storage entitlement already exists; renewal is not enabled");

    const purchaseId = randomBytes(16).toString("hex");
    const purchase = await sql.transaction(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${"storage-checkout:" + owner.ownerType + ":" + (owner.ownerUserId ?? owner.organizationId) + ":" + data.idempotencyKey}))`;
      const existing = await tx<{
        id: string; status: string; provider_order_id: string | null; amount_paise: number; payment_id: string | null;
      }>`
        select id,status,provider_order_id,amount_paise,payment_id
          from bridge_storage_purchase_orders
         where owner_type = ${owner.ownerType}
           and owner_user_id is not distinct from ${owner.ownerUserId}
           and organization_id is not distinct from ${owner.organizationId}::uuid
           and idempotency_key = ${data.idempotencyKey}
         limit 1 for update
      `;
      if (existing[0]) {
        if (existing[0].status === "PAYMENT_PENDING" && existing[0].provider_order_id) return existing[0];
        throw new Error("Storage checkout idempotency key is already being processed or is no longer reusable");
      }
      const inserted = await tx<{
        id: string; status: string; provider_order_id: string | null; amount_paise: number; payment_id: string | null;
      }>`
        insert into bridge_storage_purchase_orders
          (id,plan_id,plan_code,plan_version,included_bytes,billing_period,
           owner_type,owner_user_id,organization_id,created_by,amount_paise,currency,idempotency_key,status)
        values
          (${purchaseId}::uuid,${plan.id}::uuid,${plan.plan_code},${plan.version},${plan.included_bytes},
           ${plan.billing_period},${owner.ownerType},${owner.ownerUserId},${owner.organizationId}::uuid,
           ${actor.userId},${plan.price_paise},'INR',${data.idempotencyKey},'CREATING')
        returning id,status,provider_order_id,amount_paise,payment_id
      `;
      return inserted[0];
    });

    if (purchase.provider_order_id && purchase.payment_id) {
      return {
        orderId: purchase.provider_order_id,
        amountPaise: Number(purchase.amount_paise),
        currency: "INR",
        keyId,
        paymentRecordId: purchase.payment_id,
        purchaseOrderId: purchase.id,
      };
    }

    try {
      const providerOrder = await razorpayStorageFetch<{ id: string }>("/orders", {
        method: "POST",
        body: JSON.stringify({
          amount: Number(purchase.amount_paise),
          currency: "INR",
          receipt: ("storage-" + purchase.id).slice(0, 40),
          notes: {
            surface: "bridge",
            purpose: "workspace_storage",
            storagePurchaseOrderId: purchase.id,
            planId: plan.id,
            planCode: plan.plan_code,
            userId: actor.userId,
            ownerType: owner.ownerType,
          },
        }),
      });
      const paymentRecordId = randomBytes(16).toString("hex");
      await sql.transaction(async (tx) => {
        await tx`
          insert into bridge_payments
            (id,user_id,title_id,purpose,provider,provider_order_id,amount_paise,currency,status,idempotency_key)
          values
            (${paymentRecordId},${actor.userId},null,'workspace_storage','razorpay',
             ${providerOrder.id},${Number(purchase.amount_paise)},'INR','created',${data.idempotencyKey})
        `;
        const updated = await tx<{ id: string }>`
          update bridge_storage_purchase_orders
             set provider_order_id = ${providerOrder.id}, payment_id = ${paymentRecordId},
                 status = 'PAYMENT_PENDING', updated_at = now()
           where id = ${purchase.id}::uuid and status = 'CREATING'
           returning id
        `;
        if (!updated[0]) throw new Error("Storage checkout state changed");
      });
      await writeAudit({
        actorUserId: actor.userId,
        action: "storage.checkout.created",
        entityType: "bridge_storage_purchase_order",
        entityId: purchase.id,
        metadata: { planId: plan.id, amountPaise: Number(purchase.amount_paise), providerOrderId: providerOrder.id },
      });
      return {
        orderId: providerOrder.id,
        amountPaise: Number(purchase.amount_paise),
        currency: "INR",
        keyId,
        paymentRecordId,
        purchaseOrderId: purchase.id,
      };
    } catch (error) {
      await sql`
        update bridge_storage_purchase_orders
           set status = 'FAILED', updated_at = now()
         where id = ${purchase.id}::uuid and status = 'CREATING'
      `;
      throw error;
    }
  });

export async function grantStorageEntitlementFromCapturedPayment(opts: {
  orderId: string;
  paymentId: string;
  actorUserId?: string | null;
}) {
  const captured = await razorpayStorageFetch<{
    id: string; order_id: string; status: string; amount: number; currency: string;
  }>("/payments/" + encodeURIComponent(opts.paymentId));
  if (captured.status !== "captured" || captured.order_id !== opts.orderId) {
    throw new Error("Storage payment is not captured or does not match the Razorpay order");
  }

  const sql = await getSql();
  const payments = await sql<{
    id: string; user_id: string; provider: string; provider_order_id: string;
    provider_payment_id: string | null; amount_paise: number; currency: string; status: string; purpose: string;
  }>`
    select id,user_id,provider,provider_order_id,provider_payment_id,amount_paise,currency,status,purpose
      from bridge_payments
     where provider_order_id = ${opts.orderId}
     limit 1
  `;
  const payment = payments[0];
  if (!payment || payment.purpose !== "workspace_storage" || payment.provider !== "razorpay") {
    throw new Error("Unknown Bridge storage payment order");
  }
  if (captured.amount !== Number(payment.amount_paise) || captured.currency !== payment.currency || payment.currency !== "INR") {
    throw new Error("Storage payment amount or currency mismatch");
  }
  if (payment.provider_payment_id && payment.provider_payment_id !== opts.paymentId) {
    throw new Error("Storage order is already linked to another payment");
  }
  if (opts.actorUserId && opts.actorUserId !== payment.user_id) {
    throw new Error("Storage payment does not belong to this account");
  }
  if (!["created", "attempted", "authorized", "captured"].includes(payment.status)) {
    throw new Error("Storage payment is not eligible for entitlement activation");
  }

  const result = await sql.transaction(async (tx) => {
    const purchases = await tx<{
      id: string; plan_id: string; plan_code: string; plan_version: number; included_bytes: number;
      billing_period: "MONTH" | "YEAR" | "ONE_TIME"; owner_type: "CREATOR" | "STUDIO";
      owner_user_id: string | null; organization_id: string | null; status: string;
      payment_id: string | null; provider_payment_id: string | null;
    }>`
      select id,plan_id,plan_code,plan_version,included_bytes,billing_period,owner_type,
             owner_user_id,organization_id,status,payment_id,provider_payment_id
        from bridge_storage_purchase_orders
       where provider_order_id = ${opts.orderId}
       for update
    `;
    const purchase = purchases[0];
    if (!purchase || purchase.payment_id !== payment.id) throw new Error("Storage purchase order mapping is invalid");
    if (purchase.status === "PAID") {
      const existing = await tx<{ id: string }>`
        select id from bridge_storage_entitlements where source_payment_id = ${payment.id} limit 1
      `;
      if (!existing[0]) throw new Error("Paid storage order is missing its entitlement");
      return { purchaseOrderId: purchase.id, entitlementId: existing[0].id, duplicate: true };
    }
    if (purchase.status !== "PAYMENT_PENDING") throw new Error("Storage purchase order is not payable");
    if (purchase.owner_type === "CREATOR" && purchase.owner_user_id !== payment.user_id) {
      throw new Error("Creator storage purchase owner does not match payer");
    }
    if (purchase.owner_type === "STUDIO") {
      const membership = await tx<{ allowed: boolean }>`
        select exists (
          select 1 from bridge_organization_memberships
           where organization_id = ${purchase.organization_id}::uuid
             and user_id = ${payment.user_id}
             and membership_role = 'owner'
             and status = 'active'
        ) as allowed
      `;
      if (!membership[0]?.allowed) throw new Error("Studio storage purchase owner authorization changed");
    }

    await tx`
      update bridge_payments
         set status = 'captured', provider_payment_id = ${opts.paymentId}, verified_at = now()
       where id = ${payment.id} and status in ('created','attempted','authorized','captured')
    `;
    const granted = await tx<{ id: string }>`
      insert into bridge_storage_entitlements
        (owner_type,owner_user_id,organization_id,plan_id,allocated_bytes,status,starts_at,ends_at,
         source_service_order_id,source_payment_id,grant_idempotency_key,granted_at)
      values
        (${purchase.owner_type},${purchase.owner_user_id},${purchase.organization_id}::uuid,
         ${purchase.plan_id}::uuid,${purchase.included_bytes},'ACTIVE',now(),
         case ${purchase.billing_period}
           when 'MONTH' then now() + interval '1 month'
           when 'YEAR' then now() + interval '1 year'
           else null
         end,
         ${purchase.id},${payment.id},${"razorpay-storage:" + payment.id},now())
      on conflict (grant_idempotency_key) do nothing
      returning id
    `;
    let entitlementId = granted[0]?.id;
    if (!entitlementId) {
      const existing = await tx<{ id: string }>`
        select id from bridge_storage_entitlements
         where grant_idempotency_key = ${"razorpay-storage:" + payment.id}
         limit 1
      `;
      entitlementId = existing[0]?.id;
    }
    if (!entitlementId) throw new Error("Storage entitlement grant failed");
    await tx`
      update bridge_storage_purchase_orders
         set status = 'PAID',provider_payment_id = ${opts.paymentId},
             starts_at = coalesce(starts_at,now()),
             ends_at = coalesce(ends_at,case billing_period
               when 'MONTH' then now() + interval '1 month'
               when 'YEAR' then now() + interval '1 year'
               else null end),
             paid_at = coalesce(paid_at,now()),updated_at = now()
       where id = ${purchase.id}::uuid
    `;
    return { purchaseOrderId: purchase.id, entitlementId, duplicate: false };
  });

  if (!result.duplicate) {
    await writeAudit({
      actorUserId: opts.actorUserId ?? payment.user_id,
      action: "storage.entitlement.granted",
      entityType: "bridge_storage_entitlement",
      entityId: result.entitlementId,
      metadata: { purchaseOrderId: result.purchaseOrderId, paymentId: payment.id, razorpayPaymentId: opts.paymentId },
    });
  }
  return { ...result, paymentId: payment.id, entitled: true };
}
