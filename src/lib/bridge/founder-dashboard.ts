import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

type CountRow = { count: number | string };
type StatusRow = { status: string | null; count: number | string };
type PaymentTotals = {
  count: number | string; received: number | string; fees: number | string;
  taxes: number | string; refunded: number | string; chargebacks: number | string;
};
type SettlementTotals = {
  count: number | string; revenue: number | string; creator: number | string;
  investor: number | string; bridge: number | string;
};
type ServiceOrderTotals = { count: number | string; amount: number | string; refunded: number | string };
type PaymentEventTotals = { count: number | string; processed: number | string; distinct_payments: number | string };
type AuditRow = { action: string; entity_type: string; created_at: string | Date };

function count(row: CountRow | undefined): number {
  return Number(row?.count ?? 0);
}

function statusCounts(rows: StatusRow[]) {
  return Object.fromEntries(rows.map((row) => [row.status ?? "UNSPECIFIED", Number(row.count)]));
}

/**
 * Founder dashboard aggregate API. Reads Production operational ledgers only;
 * title asking fees are never represented as cash receipts or settlements.
 * Sensitive legal documents and evidence payloads are deliberately excluded.
 */
export const getFounderBusinessOverview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "business.read");
    assertPermission(actor, "reports.read");
    assertPermission(actor, "audit.read");

    const sql = await getSql();
    const [
      profiles, profileTypes, internalStaff, organizations, memberships, titles, titleStatuses,
      rights, rightsStatuses, legal, legalStatuses, legalEvidenceReviews, qc, qcStatuses,
      payments, paymentStatuses, settlements, loopPaymentEvents, tvodOrders, tvodStatuses,
      deals, dealStatuses, outletDeals, prospects, buyerInterest, publications,
      publicationStatuses, storySubmissions, storyCuration, storyLegal,
      storyEditorial, audit, recentAudit, licenses, serviceOrders, deliveryJobs,
    ] = await Promise.all([
      sql<CountRow>`select count(*)::bigint as count from bridge_profiles`,
      sql<StatusRow>`select account_type as status, count(*)::bigint as count from bridge_profiles group by account_type`,
      sql<CountRow>`select count(*)::bigint as count from bridge_profiles where internal_role is not null`,
      sql<CountRow>`select count(*)::bigint as count from bridge_organizations`,
      sql<CountRow>`select count(*)::bigint as count from bridge_organization_memberships`,
      sql<CountRow>`select count(*)::bigint as count from bridge_titles where merged_into_title_id is null`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_titles where merged_into_title_id is null group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_rights_grants`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_rights_grants group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_legal_cases`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_legal_cases group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_legal_evidence_reviews`,
      sql<CountRow>`select count(*)::bigint as count from bridge_qc_cases`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_qc_cases group by status`,
      sql<PaymentTotals>`select count(*)::bigint as count,
          coalesce(sum(amount_paise) filter (where status in ('captured','paid','succeeded','verified')),0)::bigint as received,
          coalesce(sum(provider_fee_paise),0)::bigint as fees,
          coalesce(sum(provider_tax_paise),0)::bigint as taxes,
          coalesce(sum(refunded_amount_paise),0)::bigint as refunded,
          coalesce(sum(chargeback_amount_paise),0)::bigint as chargebacks
        from bridge_payments`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_payments group by status`,
      sql<SettlementTotals>`select count(*)::bigint as count,
          coalesce(sum(revenue_received_paise) filter (where status='SETTLED'),0)::bigint as revenue,
          coalesce(sum(creator_payable_paise) filter (where status='SETTLED'),0)::bigint as creator,
          coalesce(sum(investor_payable_paise) filter (where status='SETTLED'),0)::bigint as investor,
          coalesce(sum(bridge_share_paise) filter (where status='SETTLED'),0)::bigint as bridge
        from bridge_title_settlements`,
      sql<PaymentEventTotals>`select count(*)::bigint as count, count(*) filter (where status='processed')::bigint as processed, count(distinct razorpay_payment_id)::bigint as distinct_payments from loop_payment_events`,
      sql<CountRow>`select count(*)::bigint as count from loop_user_tvod_entitlements`,
      sql<StatusRow>`select status, count(*)::bigint as count from loop_user_tvod_entitlements group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_deals`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_deals group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_outlet_deals`,
      sql<CountRow>`select count(*)::bigint as count from bridge_buyer_prospects`,
      sql<CountRow>`select count(*)::bigint as count from bridge_buyer_interest`,
      sql<CountRow>`select count(*)::bigint as count from bridge_loop_publications`,
      sql<StatusRow>`select authorization_status as status, count(*)::bigint as count from bridge_loop_publications group by authorization_status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_story_concept_submissions`,
      sql<StatusRow>`select curation_status as status, count(*)::bigint as count from bridge_story_concept_submissions group by curation_status`,
      sql<StatusRow>`select legal_status as status, count(*)::bigint as count from bridge_story_concept_submissions group by legal_status`,
      sql<StatusRow>`select editorial_status as status, count(*)::bigint as count from bridge_story_concept_submissions group by editorial_status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_audit_logs`,
      sql<AuditRow>`select action, entity_type, created_at from bridge_audit_logs order by created_at desc limit 8`,
      sql<CountRow>`select count(*)::bigint as count from bridge_title_licenses`,
      sql<ServiceOrderTotals>`select count(*)::bigint as count,
          coalesce(sum(amount_paise),0)::bigint as amount,
          coalesce(sum(refunded_amount_paise),0)::bigint as refunded
        from bridge_service_orders`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_delivery_jobs group by status`,
    ]);

    const payment = payments[0];
    const settlement = settlements[0];
    const serviceOrder = serviceOrders[0];
    const qcByStatus = statusCounts(qcStatuses);
    // ACTION_REQUIRED is the canonical persisted outcome for a rejected QC review.
    // Expose it in the legacy FAILED bucket as well as its explicit raw status.
    const qcFailedReviews = Number(qcByStatus.FAILED ?? 0) + Number(qcByStatus.ACTION_REQUIRED ?? 0);
    qcByStatus.FAILED = qcFailedReviews;
    const recent = recentAudit.map((row) => ({
      action: row.action,
      entity_type: row.entity_type,
      created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    }));

    return {
      generatedAt: new Date().toISOString(),
      source: "production_operational_ledgers",
      users: {
        total: count(profiles[0]),
        byAccountType: statusCounts(profileTypes),
        internalStaff: count(internalStaff[0]),
        organizations: count(organizations[0]),
        memberships: count(memberships[0]),
      },
      titles: { total: count(titles[0]), byStatus: statusCounts(titleStatuses) },
      rights: {
        grants: count(rights[0]),
        byStatus: statusCounts(rightsStatuses),
        legalCases: count(legal[0]),
        legalByStatus: statusCounts(legalStatuses),
        evidenceReviews: count(legalEvidenceReviews[0]),
      },
      qc: { cases: count(qc[0]), byStatus: qcByStatus, failedReviews: qcFailedReviews },
      finance: {
        paymentRecords: count(payment),
        verifiedReceiptsPaise: Number(payment?.received ?? 0),
        providerFeesPaise: Number(payment?.fees ?? 0),
        providerTaxesPaise: Number(payment?.taxes ?? 0),
        refundsPaise: Number(payment?.refunded ?? 0),
        chargebacksPaise: Number(payment?.chargebacks ?? 0),
        paymentByStatus: statusCounts(paymentStatuses),
        loopPaymentEvents: count(loopPaymentEvents[0]),
        loopProcessedPaymentEvents: Number(loopPaymentEvents[0]?.processed ?? 0),
        loopDistinctPaymentIds: Number(loopPaymentEvents[0]?.distinct_payments ?? 0),
        serviceOrders: count(serviceOrder),
        serviceOrderValuePaise: Number(serviceOrder?.amount ?? 0),
        serviceOrderRefundsPaise: Number(serviceOrder?.refunded ?? 0),
        settlements: count(settlement),
        settlementRevenuePaise: Number(settlement?.revenue ?? 0),
        creatorPayablePaise: Number(settlement?.creator ?? 0),
        investorPayablePaise: Number(settlement?.investor ?? 0),
        bridgeSharePaise: Number(settlement?.bridge ?? 0),
      },
      deals: { total: count(deals[0]), byStatus: statusCounts(dealStatuses), licenses: count(licenses[0]) },
      marketplace: {
        buyerProspects: count(prospects[0]),
        buyerInterests: count(buyerInterest[0]),
        outletDeals: count(outletDeals[0]),
      },
      loop: {
        publications: count(publications[0]),
        byStatus: statusCounts(publicationStatuses),
        tvodOrders: count(tvodOrders[0]),
        tvodByStatus: statusCounts(tvodStatuses),
      },
      storyConcept: {
        submissions: count(storySubmissions[0]),
        curation: statusCounts(storyCuration),
        legal: statusCounts(storyLegal),
        editorial: statusCounts(storyEditorial),
      },
      delivery: { jobsByStatus: statusCounts(deliveryJobs) },
      audit: { total: count(audit[0]), recent },
    };
  });
