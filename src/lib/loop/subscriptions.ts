import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import type { LoopSubscription } from "./types";

export const LOOP_PLANS = [
  {
    planKey: "svod_monthly",
    name: "Loop Monthly Pass",
    priceInr: 149,
    description: "Unlimited streaming of all SVOD titles, full HD playback, ad-free experience",
    durationDays: 30,
  },
  {
    planKey: "svod_annual",
    name: "Loop Annual Pass",
    priceInr: 999,
    description: "Year-long unlimited streaming, early premiere access, offline viewing priority",
    durationDays: 365,
  },
];

/**
 * Get active subscription status for consumer
 */
export const getConsumerSubscription = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<LoopSubscription> => {
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      plan_key: string;
      status: string;
      current_period_start: string | Date;
      current_period_end: string | Date;
    }>`
      select s.id, p.plan_key, s.status, s.current_period_start, s.current_period_end
      from public.loop_subscriptions s
      join public.loop_plans p on p.id = s.plan_id
      where s.user_id = ${context.userId}::uuid
        and s.status = 'active'
        and s.current_period_start <= now()
        and s.current_period_end > now()
      order by s.current_period_end desc
      limit 1
    `;

    if (!rows[0]) {
      return {
        planKey: "none",
        name: "No Active Pass",
        status: "none",
        priceInr: 0,
        startedAt: null,
        expiresAt: null,
      };
    }

    const row = rows[0];
    const plan = LOOP_PLANS.find((p) => p.planKey === row.plan_key) || LOOP_PLANS[0];

    return {
      planKey: row.plan_key,
      name: plan.name,
      status: "active",
      priceInr: plan.priceInr,
      startedAt: new Date(row.current_period_start).toISOString(),
      expiresAt: new Date(row.current_period_end).toISOString(),
    };
  });

/**
 * Activate a consumer subscription plan (Loop Pass)
 */
/**
 * Payment-gated subscription fulfillment is intentionally closed here.
 * A browser request must never create a paid subscription without a verified,
 * captured Razorpay order and idempotent webhook reconciliation.
 */
export const subscribeToLoopPass = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ planKey: z.enum(["svod_monthly", "svod_annual"]) }))
  .handler(async () => {
    throw new Error("Loop Pass checkout is unavailable until Razorpay capture reconciliation is enabled. No subscription was created.");
  });

/**
 * Rent a TVOD title for 48 hours
 */
/**
 * TVOD entitlement is created only by the server-side captured-payment
 * fulfillment path. Never grant access directly from a browser action.
 */
export const rentTvodMovie = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ loopTitleId: z.string().uuid() }))
  .handler(async () => {
    throw new Error("TVOD checkout is unavailable until a captured Razorpay payment is reconciled. No rental entitlement was created.");
  });

// Server-side order creation; fulfillment remains webhook-only.
export { createLoopTvodRentalOrder } from "./payments";
