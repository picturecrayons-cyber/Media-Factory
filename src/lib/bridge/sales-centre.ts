import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { hasPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

/**
 * Read-only Sales Centre snapshot. Payment statuses are deliberately returned
 * as source statuses; this endpoint does not infer settled revenue or mutate
 * orders, entitlements, publication, rights, or the financial ledger.
 */
export const getSalesCentreSnapshot = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    for (const permission of ["sales.pipeline.read", "sales.revenue.read"] as const) {
      if (!hasPermission(actor, permission)) throw new Error("Sales Centre access required");
    }

    const sql = await getSql();
    const [ordersByStatus, paymentEventsByStatus, dealsByStatus, serviceOrdersByStatus, ledgerByType, recentLoopOrders, recentDeals] = await Promise.all([
      sql`
        select status, count(*)::int as count, coalesce(sum(amount_paise),0)::text as amount_paise
        from public.loop_tvod_orders group by status order by status
      `,
      sql`
        select status, count(*)::int as count
        from public.loop_payment_events group by status order by status
      `,
      sql`
        select status, count(*)::int as count
        from public.bridge_deals group by status order by status
      `,
      sql`
        select status, count(*)::int as count, coalesce(sum(amount_paise),0)::text as amount_paise
        from public.bridge_service_orders group by status order by status
      `,
      sql`
        select entry_type, count(*)::int as count, coalesce(sum(amount_paise),0)::text as amount_paise
        from public.bridge_financial_ledger group by entry_type order by entry_type
      `,
      sql`
        select o.id, o.razorpay_order_id, o.razorpay_payment_id, o.status,
          o.amount_paise::text as amount_paise, o.currency, o.created_at,
          t.title as loop_title, t.slug as loop_slug
        from public.loop_tvod_orders o
        left join public.loop_titles t on t.id = o.title_id
        order by o.created_at desc limit 20
      `,
      sql`\n        select d.id, d.status, d.license_fee::text as license_fee, d.currency,\n          d.created_at, t.name as title_name, p.display_name as buyer_name\n        from public.bridge_deals d\n        left join public.bridge_titles t on t.id = d.title_id\n        left join public.bridge_profiles p on p.user_id = d.buyer_id\n        order by d.created_at desc limit 20\n      `,
    ]);

    return JSON.parse(JSON.stringify({
      actorRole: actor.internalRole,
      source: "production_database_read_only_snapshot",
      ordersByStatus,
      paymentEventsByStatus,
      dealsByStatus,
      serviceOrdersByStatus,
      ledgerByType,
      recentLoopOrders,
      recentDeals,
      loopBrowseUrl: "https://crayonsloop.in/browse",
      generatedAt: new Date().toISOString(),
    }));
  });
