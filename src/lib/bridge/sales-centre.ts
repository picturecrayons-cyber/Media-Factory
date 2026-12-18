import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { canAccessAdminWorkstations, hasPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

/**
 * Read-only Sales Centre snapshot. Provider/order/ledger amounts are returned
 * as source evidence; this endpoint never mutates payments, entitlements,
 * publication, rights, or the financial ledger.
 */
export const getSalesCentreSnapshot = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const isAdminOperator = canAccessAdminWorkstations(actor);
    if (!isAdminOperator && (
      !hasPermission(actor, "sales.pipeline.read") ||
      !hasPermission(actor, "sales.revenue.read")
    )) {
      throw new Error("Sales Centre access required");
    }

    const sql = await getSql();
    const [
      ordersByStatus,
      paymentEventsByStatus,
      dealsByStatus,
      serviceOrdersByStatus,
      ledgerByType,
      recentLoopOrders,
      recentDeals,
      loopTvodReconciliationRows,
    ] = await Promise.all([
      sql`
        select status, count(*)::int as count, coalesce(sum(amount_paise), 0)::text as amount_paise
        from public.loop_tvod_orders
        group by status order by status
      `,
      sql`
        select status, count(*)::int as count
        from public.loop_payment_events
        group by status order by status
      `,
      sql`
        select status, count(*)::int as count
        from public.bridge_deals
        group by status order by status
      `,
      sql`
        select status, count(*)::int as count, coalesce(sum(amount_paise), 0)::text as amount_paise
        from public.bridge_service_orders
        group by status order by status
      `,
      sql`
        select entry_type, count(*)::int as count, coalesce(sum(amount_paise), 0)::text as amount_paise
        from public.bridge_financial_ledger
        where entry_type in ('REVENUE', 'REFUND') and classification = 'BILLABLE'
        group by entry_type order by entry_type
      `,
      sql`
        select o.id, o.razorpay_order_id, o.razorpay_payment_id, o.status,
          o.amount_paise::text as amount_paise, o.currency, o.created_at,
          t.title as loop_title, t.slug as loop_slug
        from public.loop_tvod_orders o
        left join public.loop_titles t on t.id = o.title_id
        order by o.created_at desc limit 20
      `,
      sql`
        select d.id, d.status, d.license_fee::text as license_fee, d.currency,
          d.created_at, t.name as title_name, p.display_name as buyer_name
        from public.bridge_deals d
        left join public.bridge_titles t on t.id = d.title_id
        left join public.bridge_profiles p on p.user_id = d.buyer_id
        order by d.created_at desc limit 20
      `,
      sql`
        with orders as (
          select
            count(*) filter (where status in ('captured', 'refunded'))::int as bound_order_count,
            coalesce(sum(amount_paise) filter (where status in ('captured', 'refunded')), 0)::text as order_capture_paise,
            count(*) filter (where status = 'created' and created_at < now() - interval '30 minutes')::int as stale_created_orders,
            count(*) filter (where status = 'reconciliation_required')::int as reconciliation_required_orders
          from public.loop_tvod_orders
        ),
        captures as (
          select count(*)::int as ledger_capture_count,
            coalesce(sum(amount_paise), 0)::text as ledger_capture_paise
          from public.bridge_financial_ledger
          where entry_type = 'REVENUE' and metadata->>'ledger_source' = 'loop_tvod'
        ),
        refunds as (
          select count(*)::int as ledger_refund_count,
            coalesce(sum(amount_paise), 0)::text as ledger_refund_paise
          from public.bridge_financial_ledger
          where entry_type = 'REFUND' and metadata->>'ledger_source' = 'loop_tvod'
        ),
        events as (
          select
            count(*) filter (where event_name = 'refund.processed' and status = 'processed')::int as processed_refund_events,
            count(*) filter (
              where event_name in ('payment.captured', 'refund.processed', 'tvod_fulfilled')
                and status not in ('processed', 'refunded')
            )::int as pending_payment_events
          from public.loop_payment_events
        )
        select orders.*, captures.*, refunds.*, events.* from orders, captures, refunds, events
      `,
    ]);

    const reconciliation = loopTvodReconciliationRows[0] ?? {};
    const boundOrders = Number(reconciliation.bound_order_count ?? 0);
    const orderCapturePaise = BigInt(String(reconciliation.order_capture_paise ?? 0));
    const ledgerCaptureCount = Number(reconciliation.ledger_capture_count ?? 0);
    const ledgerCapturePaise = BigInt(String(reconciliation.ledger_capture_paise ?? 0));
    const processedRefundEvents = Number(reconciliation.processed_refund_events ?? 0);
    const ledgerRefundCount = Number(reconciliation.ledger_refund_count ?? 0);
    const ledgerRefundPaise = BigInt(String(reconciliation.ledger_refund_paise ?? 0));
    const reconciliationReasons: string[] = [];

    if (boundOrders === 0) reconciliationReasons.push("No captured Loop TVOD orders are available to reconcile.");
    if (boundOrders !== ledgerCaptureCount || orderCapturePaise !== ledgerCapturePaise) {
      reconciliationReasons.push("Captured Loop orders do not match Bridge TVOD revenue ledger entries.");
    }
    if (processedRefundEvents !== ledgerRefundCount) {
      reconciliationReasons.push("Processed Loop refund events do not match Bridge TVOD refund ledger entries.");
    }
    if (Number(reconciliation.pending_payment_events ?? 0) > 0) {
      reconciliationReasons.push("Payment or refund events remain pending.");
    }
    if (Number(reconciliation.stale_created_orders ?? 0) > 0) {
      reconciliationReasons.push("Stale unpaid TVOD orders require review.");
    }
    if (Number(reconciliation.reconciliation_required_orders ?? 0) > 0) {
      reconciliationReasons.push("Loop orders are marked reconciliation_required.");
    }
    if (ledgerRefundPaise > ledgerCapturePaise) {
      reconciliationReasons.push("Recorded TVOD refunds exceed captured TVOD revenue.");
    }

    const loopTvodReconciliation = {
      status: reconciliationReasons.length === 0 ? "PASS" : "NOT VERIFIED",
      boundOrders,
      orderCapturePaise: orderCapturePaise.toString(),
      ledgerCaptureCount,
      ledgerCapturePaise: ledgerCapturePaise.toString(),
      processedRefundEvents,
      ledgerRefundCount,
      ledgerRefundPaise: ledgerRefundPaise.toString(),
      pendingPaymentEvents: Number(reconciliation.pending_payment_events ?? 0),
      staleCreatedOrders: Number(reconciliation.stale_created_orders ?? 0),
      reconciliationRequiredOrders: Number(reconciliation.reconciliation_required_orders ?? 0),
      reasons: reconciliationReasons,
    };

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
      loopTvodReconciliation,
      loopBrowseUrl: "https://crayonsloop.in/browse",
      generatedAt: new Date().toISOString(),
    }));
  });
