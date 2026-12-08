import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

type CountRow = { count: number | string };
type StatusRow = { status: string | null; count: number | string };

function count(row: CountRow | undefined): number {
  return Number(row?.count ?? 0);
}

function statusCounts(rows: StatusRow[]) {
  return Object.fromEntries(rows.map((row) => [row.status ?? "UNSPECIFIED", Number(row.count)]));
}

/**
 * Founder dashboard aggregate API. Reads operational ledgers only; it never
 * substitutes title asking fees for cash receipts or settlement values.
 * Sensitive document/evidence payloads are deliberately excluded.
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
      payments, paymentStatuses, settlements, tvodOrders, tvodStatuses,
      deals, dealStatuses, outletDeals, prospects, buyerInterest, publications,
      publicationStatuses, storySubmissions, storyCuration, storyLegal,
      storyEditorial, audit, recentAudit, licenses, serviceOrders, deliveryJobs,
    ] = await Promise.all([
      sql<CountRow>`select count(*)::bigint as count from bridge_profiles`,
      sql<CountRow>`select count(*)::bigint as count from bridge_organizations`,
      sql<CountRow>`select count(*)::bigint as count from bridge_organization_memberships`,
      sql<CountRow>`select count(*)::bigint as count from bridge_titles where merged_into_title_id is null`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_titles where merged_into_title_id is null group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_rights_grants`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_rights_grants group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_legal_cases`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_legal_cases group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_qc_cases`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_qc_cases group by status`,
      sql<{
        count: number | string; received: number | string; fees: number | string;
        taxes: number | string; refunded: number | string; chargebacks: number | string;
      }>`select count(*)::bigint as count,
          coalesce(sum(amount_paise) filter (where status in ('captured','paid','succeeded','verified')),0)::bigint as received,
          coalesce(sum(provider_fee_paise),0)::bigint as fees,
          coalesce(sum(provider_tax_paise),0)::bigint as taxes,
          coalesce(sum(refunded_amount_paise),0)::bigint as refunded,
          coalesce(sum(chargeback_amount_paise),0)::bigint as chargebacks
        from bridge_payments`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_payments group by status`,
      sql<{
        count: number | string; revenue: number | string; creator: number | string;
        investor: number | string; bridge: number | string;
      }>`select count(*)::bigint as count,
          coalesce(sum(revenue_received_paise),0)::bigint as revenue,
          coalesce(sum(creator_payable_paise),0)::bigint as creator,
          coalesce(sum(investor_payable_paise),0)::bigint as investor,
          coalesce(sum(bridge_share_paise),0)::bigint as bridge
        from bridge_title_settlements`,
      sql<CountRow>`select count(*)::bigint as count from loop_tvod_orders`,
      sql<StatusRow>`select status, count(*)::bigint as count from loop_tvod_orders group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_deals`,
      sql<StatusRow>`select status, count(*)::bigint as count from bridge_deals group by status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_buyer_prospects`,
      sql<CountRow>`select count(*)::bigint as count from bridge_buyer_interest`,
      sql<CountRow>`select count(*)::bigint as count from bridge_loop_publications`,
      sql<StatusRow>`select authorization_status as status, count(*)::bigint as count from bridge_loop_publications group by authorization_status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_story_concept_submissions`,
      sql<StatusRow>`select curation_status as status, count(*)::bigint as count from bridge_story_concept_submissions group by curation_status`,
      sql<StatusRow>`select legal_status as status, count(*)::bigint as count from bridge_story_concept_submissions group by legal_status`,
      sql<StatusRow>`select editorial_status as status, count(*)::bigint as count from bridge_story_concept_submissions group by editorial_status`,
      sql<CountRow>`select count(*)::bigint as count from bridge_audit_logs`,
      sql<{ action: string; entity_type: string; created_at: string }>`select action, entity_type, created_at from bridge_audit_logs order by created_at desc limit 8`,
      sql<CountRow>`select count(*)::bigint as count from bridge_title_licenses`,
    ]);

    const payment = payments[0];
    const settlement = settlements[0];
    return JSON.parse(JSON.stringify({
      generatedAt: new Date().toISOString(),
      source: "production_operational_ledgers",
      users: { total: count(profiles), byAccountType: statusCounts(profileTypes), internalStaff: count(internalStaff), organizations: count(organizations), memberships: count(memberships) },
      titles: { total: count(titles), byStatus: statusCounts(titleStatuses) },
      rights: { grants: count(rights), byStatus: statusCounts(rightsStatuses), legalCases: count(legal), legalByStatus: statusCounts(legalStatuses), evidenceReviews: count(legalEvidenceReviews) },
      qc: { cases: count(qc), byStatus: statusCounts(qcStatuses) },
      finance: {
        paymentRecords: count(payment),
        verifiedReceiptsPaise: Number(payment?.received ?? 0),
        providerFeesPaise: Number(payment?.fees ?? 0),
        providerTaxesPaise: Number(payment?.taxes ?? 0),
        refundsPaise: Number(payment?.refunded ?? 0),
        chargebacksPaise: Number(payment?.chargebacks ?? 0),
        paymentByStatus: statusCounts(paymentStatuses),
        serviceOrders: count(serviceOrders),
        serviceOrderValuePaise: Number(serviceOrders[0]?.amount ?? 0),
        serviceOrderRefundsPaise: Number(serviceOrders[0]?.refunded ?? 0),
        settlements: count(settlement),
        settlementRevenuePaise: Number(settlement?.revenue ?? 0),
        creatorPayablePaise: Number(settlement?.creator ?? 0),
        investorPayablePaise: Number(settlement?.investor ?? 0),
        bridgeSharePaise: Number(settlement?.bridge ?? 0),
      },
      deals: { total: count(deals), byStatus: statusCounts(dealStatuses), licenses: count(licenses) },
      marketplace: { buyerProspects: count(prospects), buyerInterests: count(buyerInterest), outletDeals: count(outletDeals) },
      loop: { publications: count(publications), byStatus: statusCounts(publicationStatuses), tvodOrders: count(tvodOrders), tvodByStatus: statusCounts(tvodStatuses) },
      storyConcept: { submissions: count(storySubmissions), curation: statusCounts(storyCuration), legal: statusCounts(storyLegal), editorial: statusCounts(storyEditorial) },
      delivery: { jobsByStatus: statusCounts(deliveryJobs) },
      audit: { total: count(audit), recent: recentAudit },
    }), (_, value) => typeof value === "bigint" ? value.toString() : value);
  });
