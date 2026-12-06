import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { bridgeEnv } from "./env";
import { paymentVerifyBody, verifyRazorpaySignature } from "./razorpay-crypto";
import { STORY_CONCEPT_ENABLED, STORY_CONCEPT_SERVICE_CODE } from "./story-concept";
import { calculateStoryConceptCheckoutTotals } from "./story-concept-pricing";
import { notifyStoryConceptSuperAdmin } from "./story-concept-review";

const payloadSchema = z.object({
  titleName: z.string().trim().min(1).max(160),
  logline: z.string().trim().min(10).max(500),
  synopsis: z.string().trim().min(40).max(8000),
  genre: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  estimatedBudgetRange: z.string().max(80).nullable().optional(),
  targetPlatforms: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  treatmentUrl: z.string().url().max(500).nullable().optional().or(z.literal("")),
  screenplayUrl: z.string().url().max(500).nullable().optional().or(z.literal("")),
  language: z.string().trim().min(2).max(40).default("Malayalam"),
});

const checkoutSchema = payloadSchema.extend({
  idempotencyKey: z.string().min(16).max(80),
});

type RazorpayPayment = {
  id: string;
  order_id: string;
  status: string;
  amount: number;
  currency: string;
  fee?: number | null;
  tax?: number | null;
};

function requireRazorpayKeys() {
  const keyId = bridgeEnv.razorpayKeyId();
  const keySecret = bridgeEnv.razorpayKeySecret();
  if (!keyId || !keySecret) throw new Error("Razorpay Test Mode credentials are not configured for this Preview.");
  if (process.env.BRIDGE_DATABASE_TARGET === "staging" && !keyId.startsWith(["rzp", "test"].join("_") + "_")) {
    throw new Error("Preview checkout accepts Test Mode Razorpay keys only. Live payments are disabled.");
  }
  return { keyId, keySecret };
}

async function razorpayFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { keyId, keySecret } = requireRazorpayKeys();
  const auth = Buffer.from(keyId + ":" + keySecret).toString("base64");
  const response = await fetch("https://api.razorpay.com/v1" + path, {
    ...init,
    headers: {
      Authorization: "Basic " + auth,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) throw new Error("Razorpay request failed. No submission was accepted.");
  return (await response.json()) as T;
}

function slugify(name: string, id: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return (base || "concept") + "-" + id.slice(0, 6);
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableSerialize).join(",") + "]";
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + stableSerialize(item)).join(",") + "}";
  }
  return JSON.stringify(value);
}

type StoryConceptPayload = z.infer<typeof payloadSchema>;

function normalizePayload(value: StoryConceptPayload) {
  return {
    titleName: value.titleName,
    logline: value.logline,
    synopsis: value.synopsis,
    genre: value.genre,
    estimatedBudgetRange: value.estimatedBudgetRange ?? null,
    targetPlatforms: value.targetPlatforms,
    treatmentUrl: value.treatmentUrl || null,
    screenplayUrl: value.screenplayUrl || null,
    language: value.language,
  };
}


export const createStoryConceptPaymentOrder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(checkoutSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    if (!STORY_CONCEPT_ENABLED) throw new Error("Story / Concept paid submissions are not enabled on this Preview yet.");
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("A verified Creator or Studio account is required.");
    }
    assertPermission(actor, "title.create");
    const { keyId } = requireRazorpayKeys();
    const sql = await getSql();

    const result = await sql.transaction(async (tx) => {
      const existing = await tx<{
        id: string; title_id: string; payload: Record<string, unknown>; subtotal_paise: number;
        tax_paise: number; total_paise: number; provider_order_id: string | null; status: string;
      }>`
        select id,title_id,payload,subtotal_paise,tax_paise,total_paise,provider_order_id,status
        from public.bridge_story_concept_checkout_intents
        where user_id=${actor.userId} and idempotency_key=${data.idempotencyKey}
        for update
      `;
      let intent = existing[0];

      if (intent?.status === "PAID") throw new Error("This Story / Concept submission has already been paid.");
      if (intent && stableSerialize(normalizePayload(payloadSchema.parse(intent.payload))) !== stableSerialize(normalizePayload(payloadSchema.parse(data)))) {
        throw new Error("This checkout was started with different submission details. Start a new checkout.");
      }
      if (intent && ["FAILED", "EXPIRED"].includes(intent.status)) {
        throw new Error("This checkout expired. Start a new submission checkout.");
      }
      if (intent?.provider_order_id) {
        return {
          intentId: intent.id,
          titleId: intent.title_id,
          orderId: intent.provider_order_id,
          subtotalPaise: Number(intent.subtotal_paise),
          taxPaise: Number(intent.tax_paise),
          amountPaise: Number(intent.total_paise),
          currency: "INR" as const,
          keyId,
        };
      }

      if (!intent) {
        const [catalog] = await tx<{ active: boolean }>`
          select active from public.bridge_service_catalog
          where code=${STORY_CONCEPT_SERVICE_CODE} and customer_visible=true
          limit 1
        `;
        if (!catalog?.active) throw new Error("Story / Concept submission is not currently available.");

        const rates = await tx<{ id: string; version: number; base_price_paise: number }>`
          select id,version,base_price_paise
          from public.bridge_service_rates
          where service_code=${STORY_CONCEPT_SERVICE_CODE}
            and active=true and currency='INR'
            and effective_from<=now() and (effective_to is null or effective_to>now())
          order by effective_from desc,version desc limit 1
        `;
        const rate = rates[0];
        if (!rate || Number(rate.base_price_paise) !== 149900) {
          throw new Error("The approved Story / Concept fee is not configured at ₹1,499. Checkout is blocked.");
        }
        const taxes = await tx<{ id: string; rate_percent: number }>`
          select id,rate_percent from public.bridge_tax_rates
          where active=true and currency='INR'
            and effective_from<=now() and (effective_to is null or effective_to>now())
          order by effective_from desc limit 1
        `;
        const taxRate = taxes[0];
        if (!taxRate || Number(taxRate.rate_percent) < 0 || Number(taxRate.rate_percent) > 100) {
          throw new Error("Applicable GST rate is not configured. Checkout is blocked.");
        }

        const { subtotalPaise, taxPaise, totalPaise } = calculateStoryConceptCheckoutTotals(Number(taxRate.rate_percent));
        const titleId = randomBytes(16).toString("hex");
        const titleSlug = slugify(data.titleName, titleId);
        await tx`
          insert into public.bridge_titles
            (id,slug,name,owner_user_id,owner_account_type,status,synopsis,language,content_type,
             owner_organization_id,submission_type)
          values
            (${titleId},${titleSlug},${data.titleName},${actor.userId},${actor.accountType},
             'DRAFT',${data.synopsis},${data.language},'OTHER',
             ${actor.accountType === "studio" ? actor.organizationId ?? null : null},'story_concept')
        `;
        await tx`
          insert into public.bridge_title_events(title_id,from_status,to_status,actor_user_id,note)
          values(${titleId},null,'DRAFT',${actor.userId},'Story / Concept checkout created; submission awaits captured payment')
        `;
        const intentId = randomBytes(16).toString("hex");
        const inserted = await tx<{ id: string }>`
          insert into public.bridge_story_concept_checkout_intents
            (id,user_id,title_id,idempotency_key,payload,service_rate_id,tax_rate_id,rate_version,
             subtotal_paise,tax_paise,total_paise,status)
          values
            (${intentId}::uuid,${actor.userId},${titleId},${data.idempotencyKey},
             ${JSON.stringify(normalizePayload(payloadSchema.parse(data)))}::jsonb,
             ${rate.id}::uuid,${taxRate.id}::uuid,${rate.version},
             ${subtotalPaise},${taxPaise},${totalPaise},'CREATED')
          returning id
        `;
        if (!inserted[0]) throw new Error("Could not create Story / Concept checkout.");
        intent = {
          id: intentId, title_id: titleId, payload: {}, subtotal_paise: subtotalPaise,
          tax_paise: taxPaise, total_paise: totalPaise, provider_order_id: null, status: "CREATED",
        };
      }

      const order = await razorpayFetch<{ id: string; amount: number; currency: string }>("/orders", {
        method: "POST",
        body: JSON.stringify({
          amount: Number(intent.total_paise),
          currency: "INR",
          receipt: data.idempotencyKey.slice(0, 40),
          notes: {
            purpose: "story_concept_submission",
            checkoutIntentId: intent.id,
            titleId: intent.title_id,
            userId: actor.userId,
          },
        }),
      });
      if (order.amount !== Number(intent.total_paise) || order.currency !== "INR") {
        throw new Error("Razorpay returned an unexpected amount or currency.");
      }
      const paymentId = randomBytes(16).toString("hex");
      const payment = await tx<{ id: string }>`
        insert into public.bridge_payments
          (id,user_id,title_id,purpose,provider,provider_order_id,amount_paise,currency,status,
           idempotency_key,service_code,subtotal_paise,tax_paise,pricing_rate_version,tax_rate_id)
        select
          ${paymentId},${actor.userId},${intent.title_id},'story_concept_submission','razorpay',
          ${order.id},${Number(intent.total_paise)},'INR','created',${data.idempotencyKey},
          ${STORY_CONCEPT_SERVICE_CODE},${Number(intent.subtotal_paise)},${Number(intent.tax_paise)},
          i.rate_version,i.tax_rate_id
        from public.bridge_story_concept_checkout_intents i
        where i.id=${intent.id}::uuid
        returning id
      `;
      if (!payment[0]) throw new Error("Could not save the Razorpay payment record.");
      await tx`
        update public.bridge_story_concept_checkout_intents
        set provider_order_id=${order.id},payment_id=${paymentId},status='ORDERED',updated_at=now()
        where id=${intent.id}::uuid
      `;
      return {
        intentId: intent.id,
        titleId: intent.title_id,
        orderId: order.id,
        subtotalPaise: Number(intent.subtotal_paise),
        taxPaise: Number(intent.tax_paise),
        amountPaise: Number(intent.total_paise),
        currency: "INR" as const,
        keyId,
      };
    });

    await writeAudit({
      actorUserId: actor.userId,
      action: "story_concept.checkout_created",
      entityType: "bridge_story_concept_checkout_intent",
      entityId: result.intentId,
      metadata: { titleId: result.titleId, subtotalPaise: result.subtotalPaise, taxPaise: result.taxPaise, amountPaise: result.amountPaise },
    });
    return result;
  });

export async function captureStoryConceptPaymentFromProvider(opts: {
  orderId: string;
  paymentId: string;
  actorUserId?: string | null;
}) {
  const captured = await razorpayFetch<RazorpayPayment>("/payments/" + encodeURIComponent(opts.paymentId));
  if (captured.status !== "captured" || captured.order_id !== opts.orderId) {
    throw new Error("Story / Concept payment is not captured or does not match the order.");
  }

  const sql = await getSql();
  const result = await sql.transaction(async (tx) => {
    const rows = await tx<{
      intent_id: string; user_id: string; title_id: string; payload: Record<string, unknown>;
      status: string; total_paise: number; subtotal_paise: number; tax_paise: number;
      tax_rate_id: string; payment_record_id: string; payment_status: string;
      provider_payment_id: string | null; currency: string; purpose: string;
    }>`
      select i.id as intent_id,i.user_id,i.title_id,i.payload,i.status,i.total_paise,
        i.subtotal_paise,i.tax_paise,i.tax_rate_id,
        p.id as payment_record_id,p.status as payment_status,p.provider_payment_id,p.currency,p.purpose
      from public.bridge_story_concept_checkout_intents i
      join public.bridge_payments p on p.id=i.payment_id
      where i.provider_order_id=${opts.orderId}
      for update of i,p
    `;
    const item = rows[0];
    if (!item || item.purpose !== "story_concept_submission") throw new Error("Unknown Story / Concept payment order.");
    if (opts.actorUserId && opts.actorUserId !== item.user_id) throw new Error("Payment does not belong to this account.");
    if (captured.amount !== Number(item.total_paise) || captured.currency !== item.currency || item.currency !== "INR") {
      throw new Error("Story / Concept payment amount or currency mismatch.");
    }
    if (item.status === "PAID") {
      if (item.provider_payment_id && item.provider_payment_id !== opts.paymentId) {
        throw new Error("This checkout is already linked to another captured payment.");
      }
      const existingConcept = await tx<{ id: string }>`
        select id from public.bridge_story_concept_submissions where title_id=${item.title_id} limit 1
      `;
      if (!existingConcept[0]) throw new Error("Paid checkout is missing its Story / Concept submission record.");
      return { titleId: item.title_id, conceptId: existingConcept[0].id, paymentId: item.payment_record_id, alreadyPaid: true };
    }

    const payload = payloadSchema.parse(item.payload);
    await tx`
      update public.bridge_payments
      set status='captured',provider_payment_id=${opts.paymentId},verified_at=now(),
          provider_fee_paise=${captured.fee ?? null},provider_tax_paise=${captured.tax ?? null}
      where id=${item.payment_record_id} and status<>'captured'
    `;
    const concepts = await tx<{ id: string }>`
      insert into public.bridge_story_concept_submissions
        (title_id,logline,synopsis,treatment_url,screenplay_url,genre,estimated_budget_range,
         target_platforms,curation_status,payment_id,payment_status,paid_at)
      values
        (${item.title_id},${payload.logline},${payload.synopsis},${payload.treatmentUrl || null},
         ${payload.screenplayUrl || null},${payload.genre},${payload.estimatedBudgetRange ?? null},
         ${payload.targetPlatforms},'PENDING',${item.payment_record_id},'PAID',now())
      on conflict(title_id) do nothing
      returning id
    `;
    let conceptId = concepts[0]?.id;
    if (!conceptId) {
      const existing = await tx<{ id: string }>`
        select id from public.bridge_story_concept_submissions where title_id=${item.title_id} limit 1
      `;
      conceptId = existing[0]?.id;
    }
    if (!conceptId) throw new Error("Could not create the paid Story / Concept submission.");
    await tx`
      update public.bridge_story_concept_checkout_intents
      set status='PAID',updated_at=now() where id=${item.intent_id}::uuid
    `;
    await tx.query(
      "insert into public.bridge_financial_ledger(title_id,payment_id,service_code,entry_type,classification,amount_paise,currency,reference,metadata,idempotency_key) values($1,$2,$3,'REVENUE','BILLABLE',$4,'INR',$5,$6::jsonb,$7) on conflict(idempotency_key) where idempotency_key is not null do nothing",
      [
        item.title_id,item.payment_record_id,STORY_CONCEPT_SERVICE_CODE,Number(item.subtotal_paise),
        opts.orderId,JSON.stringify({purpose:"story_concept_submission",subtotalPaise:Number(item.subtotal_paise),taxPaise:Number(item.tax_paise),taxRateId:item.tax_rate_id}),
        "story-concept-revenue:"+item.payment_record_id,
      ],
    );
    if (Number(item.tax_paise) > 0) {
      await tx.query(
        "insert into public.bridge_financial_ledger(title_id,payment_id,service_code,entry_type,classification,amount_paise,currency,reference,metadata,idempotency_key) values($1,$2,$3,'TAX','INTERNAL',$4,'INR',$5,$6::jsonb,$7) on conflict(idempotency_key) where idempotency_key is not null do nothing",
        [
          item.title_id,item.payment_record_id,STORY_CONCEPT_SERVICE_CODE,Number(item.tax_paise),
          opts.orderId,JSON.stringify({purpose:"story_concept_submission",taxRateId:item.tax_rate_id}),
          "story-concept-tax:"+item.payment_record_id,
        ],
      );
    }
    if (Number(captured.fee ?? 0) > 0) {
      await tx.query(
        "insert into public.bridge_financial_ledger(title_id,payment_id,service_code,entry_type,classification,amount_paise,currency,reference,metadata,idempotency_key) values($1,$2,$3,'PAYMENT_FEE','INTERNAL',$4,'INR',$5,$6::jsonb,$7) on conflict(idempotency_key) where idempotency_key is not null do nothing",
        [
          item.title_id,item.payment_record_id,STORY_CONCEPT_SERVICE_CODE,Number(captured.fee),
          opts.paymentId,JSON.stringify({provider:"razorpay",providerTaxPaise:Number(captured.tax ?? 0)}),
          "story-concept-payment-fee:"+item.payment_record_id,
        ],
      );
    }
    await tx`
      insert into public.bridge_story_concept_review_events
        (concept_id,title_id,from_status,to_status,actor_user_id,note)
      values
        (${conceptId}::uuid,${item.title_id},null,'PENDING',${opts.actorUserId ?? item.user_id},
         'Payment captured. Story / Concept submission entered the review queue.')
    `;
    await tx`
      insert into public.bridge_story_concept_notifications
        (concept_id,title_id,recipient_user_id,message)
      values
        (${conceptId}::uuid,${item.title_id},${item.user_id},
         'Payment received. Your Story / Concept submission is now in the review queue.')
    `;
    await writeAudit({
      actorUserId: opts.actorUserId ?? item.user_id,
      action: "story_concept.payment_captured",
      entityType: "bridge_story_concept_submission",
      entityId: conceptId,
      metadata: { titleId: item.title_id, paymentId: item.payment_record_id, orderId: opts.orderId },
    }, tx);
    return { titleId: item.title_id, conceptId, paymentId: item.payment_record_id, alreadyPaid: false };
  });
  if (!result.alreadyPaid) {
    await notifyStoryConceptSuperAdmin({
      conceptId: result.conceptId,
      titleId: result.titleId,
      message: "A paid Story / Concept submission has entered the Super Admin review queue.",
    });
  }
  return result;
}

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
    const { keySecret } = requireRazorpayKeys();
    const valid = verifyRazorpaySignature({
      secret: keySecret,
      body: paymentVerifyBody(data.orderId, data.paymentId),
      signature: data.signature,
    });
    if (!valid) throw new Error("Invalid Razorpay payment signature.");
    return captureStoryConceptPaymentFromProvider({
      orderId: data.orderId,
      paymentId: data.paymentId,
      actorUserId: actor.userId,
    });
  });
