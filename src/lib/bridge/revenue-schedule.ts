import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";

const scheduleInput = z.object({
  channelKey: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  channelName: z.string().trim().min(2).max(120),
  channelType: z.enum(["SVOD","AVOD","TVOD","BROADCAST","AGGREGATOR","FIXED_FEE","OTHER"]),
  reportingCadence: z.enum(["MONTHLY","QUARTERLY","FIXED_FEE","CONTRACT_DEFINED"]),
  estimateDelayDays: z.number().int().min(0).max(730).nullable(),
  paymentDelayDays: z.number().int().min(0).max(730).nullable(),
  paymentWeekday: z.number().int().min(0).max(6).nullable(),
  currency: z.string().length(3).nullable(),
  scheduleStatus: z.enum(["REFERENCE_ONLY","CONTRACT_CONFIRMED","NOT_CONFIGURED","INACTIVE"]),
  sourceReference: z.string().trim().max(500).nullable(),
  effectiveFrom: z.string().date().nullable(),
  effectiveTo: z.string().date().nullable(),
}).refine(v => v.effectiveTo === null || v.effectiveFrom === null || v.effectiveTo >= v.effectiveFrom, "Invalid effective dates")
.refine(v => v.scheduleStatus !== "CONTRACT_CONFIRMED" || Boolean(v.sourceReference?.trim()), "Confirmed schedules require a source reference")
.refine(v => v.reportingCadence !== "CONTRACT_DEFINED" || (v.estimateDelayDays === null && v.paymentDelayDays === null && v.paymentWeekday === null), "Contract-defined schedules must not contain guessed dates");

export const listDistributionRevenue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.read");
    const sql = await getSql();
    const [channels, totals] = await Promise.all([
      sql<{
        id: string; channel_key: string; channel_name: string; channel_type: string;
        reporting_cadence: string; estimate_delay_days: number | null;
        payment_delay_days: number | null; payment_weekday: number | null;
        currency: string | null; schedule_status: string; source_reference: string | null;
        effective_from: string | null; effective_to: string | null;
      }>`select id,channel_key,channel_name,channel_type,reporting_cadence,estimate_delay_days,
        payment_delay_days,payment_weekday,currency,schedule_status,source_reference,effective_from,effective_to
        from bridge_channel_schedules where schedule_status <> 'INACTIVE'
        order by channel_name asc, effective_from desc nulls last`,
      sql<{ verified_settlements: string; unverified_settlements: string; statement_count: number; paid_periods_12m: number }>`
        select
          coalesce(sum(amount_minor) filter (where verification_status='VERIFIED' and currency='INR'),0)::text as verified_settlements,
          coalesce(sum(amount_minor) filter (where verification_status<>'VERIFIED' and currency='INR'),0)::text as unverified_settlements,
          (select count(*)::int from bridge_channel_statements) as statement_count,
          (select count(distinct (channel_key, settlement_period_start, settlement_period_end))::int
            from bridge_channel_settlements where verification_status='VERIFIED'
            and received_at >= now() - interval '12 months') as paid_periods_12m
        from bridge_channel_settlements`,
    ]);
    return {
      channels,
      totals: {
        verifiedSettlementMinor: totals[0]?.verified_settlements ?? "0",
        unverifiedSettlementMinor: totals[0]?.unverified_settlements ?? "0",
        statementCount: totals[0]?.statement_count ?? 0,
        paidPeriodsLast12Months: totals[0]?.paid_periods_12m ?? 0,
      },
    };
  });

export const saveDistributionChannelSchedule = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(scheduleInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");
    const sql = await getSql();
    const [saved] = await sql`
      insert into bridge_channel_schedules
        (channel_key,channel_name,channel_type,reporting_cadence,estimate_delay_days,payment_delay_days,
         payment_weekday,currency,schedule_status,source_reference,effective_from,effective_to,created_by)
      values
        (${data.channelKey},${data.channelName},${data.channelType},${data.reportingCadence},
         ${data.estimateDelayDays},${data.paymentDelayDays},${data.paymentWeekday},
         ${data.currency?.toUpperCase() ?? null},${data.scheduleStatus},${data.sourceReference},
         ${data.effectiveFrom},${data.effectiveTo},${actor.userId})
      on conflict (channel_key,(COALESCE(effective_from, DATE '0001-01-01')))
      do update set channel_name=excluded.channel_name,channel_type=excluded.channel_type,
        reporting_cadence=excluded.reporting_cadence,estimate_delay_days=excluded.estimate_delay_days,
        payment_delay_days=excluded.payment_delay_days,payment_weekday=excluded.payment_weekday,
        currency=excluded.currency,schedule_status=excluded.schedule_status,
        source_reference=excluded.source_reference,effective_to=excluded.effective_to,updated_at=now()
      returning id,channel_key,schedule_status
    `;
    if (!saved) throw new Error("Channel schedule save failed");
    return { id: String(saved.id), channelKey: String(saved.channel_key), scheduleStatus: String(saved.schedule_status) };
  });
