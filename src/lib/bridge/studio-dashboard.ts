import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { hasPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

type JsonData = string | number | boolean | null | JsonData[] | { [key: string]: JsonData };
type TitleLicenseDetailRow = {
  id: string; title_id: string; title_name: string; status: string; scope: string;
  exclusivity: string; revenue_share_percent: number | string | null; term_years: number | null;
  effective_at: string | Date | null; expires_at: string | Date | null;
  owner_accepted_at: string | Date | null; agreement_version: string;
  rights_owner_share_percent: number | string | null; distributor_share_percent: number | string | null;
};
type LanguageRightDetailRow = {
  id: string; title_id: string; title_name: string; language_code: string;
  rights_type: string; territories: JsonData; exploitation_models: JsonData;
  status: string; window_start: string | Date | null; window_end: string | Date | null;
};
type LicensePackageDetailRow = {
  id: string; title_id: string; title_name: string; name: string;
  territories: JsonData; media: JsonData; window_start: string | Date | null;
  window_end: string | Date | null; exclusivity: string; price_paise: number | string | null;
  status: string; delivery_status: string;
};
type StudioTitleRow = {
  id: string;
  name: string;
  status: string;
  language: string;
  year: number | null;
  runtime_minutes: number | null;
  submission_type: string | null;
  updated_at: string | Date;
};
type MoneyRow = { entry_type: string; amount_paise: number | string };
type TvodSummaryRow = {
  created_orders: number; captured_orders: number; refunded_orders: number; failed_orders: number;
  reconciliation_required_orders: number; gross_amount_paise: number | string;
  refunded_amount_paise: number | string;
};
type TitlePerformanceRow = {
  title_id: string; title_name: string; captured_orders: number;
  refunded_orders: number; failed_orders: number; active_rentals: number;
  active_purchases: number; unique_viewers: number; completed_viewers: number;
  average_completion_ratio: number | string | null;
};
type ProjectRow = {
  id: string; name: string; project_code: string | null; production_type: string;
  status: string; planned_start_date: string | null; planned_end_date: string | null;
  primary_location: string | null; updated_at: string | Date;
};
type MilestoneRow = {
  id: string; title_id: string; title_name: string; milestone_key: string;
  label: string; status: string; due_at: string | Date | null;
  completed_at: string | Date | null; notes: string | null;
};
type ScheduleRow = {
  id: string; title_id: string; title_name: string; event_type: string;
  label: string; starts_at: string | Date; ends_at: string | Date;
  location: string | null; status: string; notes: string | null;
};
type ServiceRequestRow = {
  id: string; title_id: string | null; title_name: string | null; category: string;
  description: string; status: string; assigned_team: string | null;
  decision_required: boolean; created_at: string | Date; updated_at: string | Date;
};
type ServiceOrderRow = {
  id: string; quote_id: string; title_id: string; title_name: string;
  status: string; amount_paise: number | string; currency: string;
  created_at: string | Date; updated_at: string | Date; invoice_number: string | null;
  invoice_status: string | null; total_paise: number | string | null;
  refunded_amount_paise: number | string | null; paid_at: string | Date | null;
};
type ServiceQuoteRow = {
  id: string; quote_number: string; title_id: string; title_name: string;
  status: string; subtotal_paise: number | string; tax_paise: number | string;
  total_paise: number | string; currency: string; created_at: string | Date;
  expires_at: string | Date | null; accepted_at: string | Date | null;
  paid_at: string | Date | null;
};
type AssetSummaryRow = { asset_group: string; processing_state: string; count: number };
type DeliverySummaryRow = { job_type: string; status: string; count: number };
type NotificationRow = {
  id: string; category: string; title: string; message: string;
  target_path: string | null; read_at: string | Date | null; created_at: string | Date;
};
type ServiceItemRow = {
  code: string;
  category: string;
  name: string;
  description: string;
  pricing_method: string;
  unit_label: string;
  fulfillment_status: string;
  availability_verified_at: string | Date | null;
  currency: string | null;
  base_price_paise: number | null;
};
type DateValue = string | Date | null;

function iso(value: string | Date | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Read-only Studio control-centre data. Every organization-owned query is
 * constrained to the active organization membership resolved by the server.
 * Finance and licensing datasets are fetched only for their explicit roles.
 */
export const getStudioDashboardOverview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "studio" || actor.internalRole || !actor.organizationId) {
      throw new Error("Active Studio organization membership required");
    }

    const sql = await getSql();
    const memberships = await sql<{ organization_id: string }>`
      select m.organization_id::text as organization_id
      from bridge_organization_memberships m
      join bridge_organizations o on o.id = m.organization_id and o.status = 'active'
      where m.organization_id = ${actor.organizationId}::uuid
        and m.user_id = ${actor.userId}
        and m.status = 'active'
      limit 1
    `;
    if (!memberships[0]) throw new Error("Active Studio organization membership required");

    const titles = await sql<StudioTitleRow>`
      select t.id, t.name, t.status, t.language, t.year, t.runtime_minutes,
        t.submission_type, t.updated_at
      from bridge_titles t
      left join bridge_profiles owner_profile on owner_profile.user_id = t.owner_user_id
      where t.owner_account_type = 'studio'
        and (
          t.owner_organization_id = ${actor.organizationId}::uuid
          or (
            t.owner_organization_id is null
            and owner_profile.organization_id = ${actor.organizationId}::uuid
          )
        )
        and t.merged_into_title_id is null
        and t.archived_at is null
        and t.is_internal_test = false
      order by t.updated_at desc
      limit 250
    `;
    const titleIds = titles.map((title) => title.id);
    const canReadProduction = hasPermission(actor, "studio.production.read");
    const canReadServices = hasPermission(actor, "studio.services.read");

    const [
      projects,
      milestones,
      schedule,
      serviceRequests,
      serviceOrders,
      serviceQuotes,
      assetSummary,
      deliverySummary,
      serviceCatalog,
      notifications,
    ] = await Promise.all([
      canReadProduction ? sql<ProjectRow>`
        select id, name, project_code, production_type, status,
          planned_start_date, planned_end_date, primary_location, updated_at
        from bridge_production_projects
        where organization_id = ${actor.organizationId}::uuid
        order by updated_at desc
        limit 100
      ` : Promise.resolve([] as ProjectRow[]),
      canReadProduction ? sql<MilestoneRow>`
        select m.id, m.title_id, t.name as title_name, m.milestone_key,
          m.label, m.status, m.due_at, m.completed_at, m.notes
        from bridge_studio_production_milestones m
        join bridge_titles t on t.id = m.title_id
        where m.organization_id = ${actor.organizationId}::uuid
          and t.id = any(${titleIds}::text[])
        order by m.due_at asc nulls last, m.created_at desc
        limit 100
      ` : Promise.resolve([] as MilestoneRow[]),
      canReadProduction ? sql<ScheduleRow>`
        select e.id, e.title_id, t.name as title_name, e.event_type,
          e.label, e.starts_at, e.ends_at, e.location, e.status, e.notes
        from bridge_studio_schedule_events e
        join bridge_titles t on t.id = e.title_id
        where e.organization_id = ${actor.organizationId}::uuid
          and t.id = any(${titleIds}::text[])
        order by e.starts_at asc
        limit 100
      ` : Promise.resolve([] as ScheduleRow[]),
      canReadServices ? sql<ServiceRequestRow>`
        select r.id, r.title_id, t.name as title_name, r.category,
          r.description, r.status, r.assigned_team, r.decision_required,
          r.created_at, r.updated_at
        from bridge_service_requests r
        left join bridge_titles t on t.id = r.title_id
        where r.organization_id = ${actor.organizationId}::uuid
          and (r.title_id is null or t.id = any(${titleIds}::text[]))
        order by r.created_at desc
        limit 100
      ` : Promise.resolve([] as ServiceRequestRow[]),
      canReadServices ? sql<ServiceOrderRow>`
        select o.id, o.quote_id, o.title_id, t.name as title_name,
          o.status, o.amount_paise, o.currency, o.created_at, o.updated_at,
          i.invoice_number, i.status as invoice_status, i.total_paise,
          i.refunded_amount_paise, i.paid_at
        from bridge_service_orders o
        join bridge_titles t on t.id = o.title_id
        left join bridge_service_invoices i on i.order_id = o.id
        where t.id = any(${titleIds}::text[])
        order by o.created_at desc
        limit 100
      ` : Promise.resolve([] as ServiceOrderRow[]),
      canReadServices ? sql<ServiceQuoteRow>`
        select q.id, q.quote_number, q.title_id, t.name as title_name,
          q.status, q.subtotal_paise, q.tax_paise, q.total_paise, q.currency,
          q.created_at, q.expires_at, q.accepted_at, q.paid_at
        from bridge_service_quotes q
        join bridge_titles t on t.id = q.title_id
        where t.id = any(${titleIds}::text[])
        order by q.created_at desc
        limit 100
      ` : Promise.resolve([] as ServiceQuoteRow[]),
      canReadProduction ? sql<AssetSummaryRow>`
        select asset_group, processing_state, sum(count)::int as count
        from (
          select asset_group, processing_state, count(*)::int as count
          from bridge_asset_versions
          where title_id = any(${titleIds}::text[])
          group by asset_group, processing_state
          union all
          select kind as asset_group, 'LEGACY'::text as processing_state, count(*)::int as count
          from bridge_assets
          where title_id = any(${titleIds}::text[])
          group by kind
        ) asset_counts
        group by asset_group, processing_state
        order by asset_group, processing_state
      ` : Promise.resolve([] as AssetSummaryRow[]),
      canReadProduction ? sql<DeliverySummaryRow>`
        select job_type, status, count(*)::int as count
        from bridge_delivery_jobs
        where title_id = any(${titleIds}::text[])
        group by job_type, status
        order by job_type, status
      ` : Promise.resolve([] as DeliverySummaryRow[]),
      sql<ServiceItemRow>`
        select c.code, c.category, c.name, c.description,
          c.pricing_method, c.unit_label,
          c.fulfillment_status, c.availability_verified_at,
          rate.currency, rate.base_price_paise
        from bridge_service_catalog c
        left join lateral (
          select currency, base_price_paise
          from bridge_service_rates
          where service_code = c.code
            and active = true
            and currency = 'INR'
            and effective_from <= now()
            and (effective_to is null or effective_to > now())
          order by effective_from desc, version desc
          limit 1
        ) rate on true
        where c.active = true and c.customer_visible = true
        order by c.category, c.name
      `,
      sql<NotificationRow>`
        select id, category, title, message, target_path, read_at, created_at
        from bridge_notifications
        where recipient_user_id = ${actor.userId}
        order by created_at desc
        limit 12
      `,
    ]);

    const canReadLicensing = hasPermission(actor, "studio.licensing.read");
    const licensing = canReadLicensing && titleIds.length
      ? await Promise.all([
          sql<TitleLicenseDetailRow>`
            select l.id, l.title_id, t.name as title_name, l.status, l.scope,
              l.exclusivity, l.revenue_share_percent, l.term_years,
              l.effective_at, l.expires_at, l.owner_accepted_at,
              l.agreement_version, l.rights_owner_share_percent,
              l.distributor_share_percent
            from bridge_title_licenses l
            join bridge_titles t on t.id = l.title_id
            where l.title_id = any(${titleIds}::text[])
            order by l.created_at desc
            limit 100
          `,
          sql<LanguageRightDetailRow>`
            select r.id, r.title_id, t.name as title_name, r.language_code,
              r.rights_type, r.territories, r.exploitation_models, r.status,
              r.window_start, r.window_end
            from bridge_language_rights r
            join bridge_titles t on t.id = r.title_id
            where r.title_id = any(${titleIds}::text[])
            order by r.updated_at desc
            limit 100
          `,
          sql<LicensePackageDetailRow>`
            select p.id, p.title_id, t.name as title_name, p.name,
              p.territories, p.media, p.window_start, p.window_end,
              p.exclusivity, p.price_paise, p.status, p.delivery_status
            from bridge_license_packages p
            join bridge_titles t on t.id = p.title_id
            where p.title_id = any(${titleIds}::text[])
            order by p.updated_at desc
            limit 100
          `,
        ]).then(([titleLicenses, languageRights, packages]) => ({
          titleLicenses: titleLicenses.map((row) => ({
            ...row,
            effective_at: iso(row.effective_at),
            expires_at: iso(row.expires_at),
            owner_accepted_at: iso(row.owner_accepted_at),
          })),
          languageRights: languageRights.map((row) => ({
            ...row,
            window_start: iso(row.window_start),
            window_end: iso(row.window_end),
          })),
          packages: packages.map((row) => ({
            ...row,
            window_start: iso(row.window_start),
            window_end: iso(row.window_end),
          })),
        }))
      : null;

    const canReadFinance = hasPermission(actor, "studio.finance.read");
    const finance = canReadFinance
      ? await Promise.all([
          sql<MoneyRow>`
            select l.entry_type, coalesce(sum(l.amount_paise), 0)::bigint as amount_paise
            from bridge_financial_ledger l
            left join bridge_service_orders so on so.id = l.service_order_id
            where l.currency = 'INR'
              and (l.title_id = any(${titleIds}::text[])
                or (l.title_id is null and so.title_id = any(${titleIds}::text[])))
            group by l.entry_type
            order by l.entry_type
          `,
          sql<TvodSummaryRow>`
            select
              count(*) filter (where o.status = 'created')::int as created_orders,
              count(*) filter (where o.status = 'captured')::int as captured_orders,
              count(*) filter (where o.status = 'refunded')::int as refunded_orders,
              count(*) filter (where o.status = 'failed')::int as failed_orders,
              count(*) filter (where o.status = 'reconciliation_required')::int as reconciliation_required_orders,
              coalesce(sum(o.amount_paise) filter (where o.status = 'captured'), 0)::bigint as gross_amount_paise,
              coalesce(sum(o.amount_paise) filter (where o.status = 'refunded'), 0)::bigint as refunded_amount_paise
            from loop_tvod_orders o
            join loop_titles lt on lt.id = o.title_id
            where lt.bridge_title_id = any(${titleIds}::text[])
              and o.currency = 'INR'
          `,
          sql<TitlePerformanceRow>`
            with scoped_loop_titles as (
              select lt.id, lt.bridge_title_id, bt.name as title_name
              from loop_titles lt
              join bridge_titles bt on bt.id = lt.bridge_title_id
              where lt.bridge_title_id = any(${titleIds}::text[])
            ),
            order_rollup as (
              select o.title_id,
                count(*) filter (where o.status = 'captured')::int as captured_orders,
                count(*) filter (where o.status = 'refunded')::int as refunded_orders,
                count(*) filter (where o.status = 'failed')::int as failed_orders
              from loop_tvod_orders o
              join scoped_loop_titles s on s.id = o.title_id
              where o.currency = 'INR'
              group by o.title_id
            ),
            entitlement_rollup as (
              select e.title_id,
                count(*) filter (where e.access_type = 'RENTAL' and e.status = 'ACTIVE' and (e.expires_at is null or e.expires_at > now()))::int as active_rentals,
                count(*) filter (where e.access_type = 'PURCHASE' and e.status = 'ACTIVE')::int as active_purchases
              from loop_user_tvod_entitlements e
              join scoped_loop_titles s on s.id = e.title_id
              group by e.title_id
            ),
            watch_rollup as (
              select w.title_id,
                count(distinct w.user_id)::int as unique_viewers,
                count(distinct w.user_id) filter (where w.completed)::int as completed_viewers,
                avg(case when w.duration_seconds > 0
                  then least(w.position_seconds / nullif(w.duration_seconds, 0), 1.0)
                  else null end) as average_completion_ratio
              from loop_watch_progress w
              join scoped_loop_titles s on s.id = w.title_id
              group by w.title_id
            )
            select s.bridge_title_id as title_id, s.title_name,
              coalesce(o.captured_orders, 0)::int as captured_orders,
              coalesce(o.refunded_orders, 0)::int as refunded_orders,
              coalesce(o.failed_orders, 0)::int as failed_orders,
              coalesce(e.active_rentals, 0)::int as active_rentals,
              coalesce(e.active_purchases, 0)::int as active_purchases,
              coalesce(w.unique_viewers, 0)::int as unique_viewers,
              coalesce(w.completed_viewers, 0)::int as completed_viewers,
              w.average_completion_ratio
            from scoped_loop_titles s
            left join order_rollup o on o.title_id = s.id
            left join entitlement_rollup e on e.title_id = s.id
            left join watch_rollup w on w.title_id = s.id
            order by s.title_name
          `,
          sql<{ receipt_count: number; gross_amount_paise: number; net_amount_paise: number }>`
            select count(*)::int as receipt_count,
              coalesce(sum(gross_amount_paise), 0)::bigint as gross_amount_paise,
              coalesce(sum(net_amount_paise), 0)::bigint as net_amount_paise
            from bridge_licensing_receipts
            where title_id = any(${titleIds}::text[])
              and verification_status = 'VERIFIED'
              and currency = 'INR'
          `,
          sql<{ beneficiary_type: string; status: string; amount_paise: number }>`
            select beneficiary_type, status, coalesce(sum(amount_paise), 0)::bigint as amount_paise
            from bridge_licensing_allocations
            where title_id = any(${titleIds}::text[])
              and currency = 'INR'
            group by beneficiary_type, status
            order by beneficiary_type, status
          `,
          sql<{ invoice_count: number; outstanding_count: number; outstanding_amount_paise: number }>`
            select count(*)::int as invoice_count,
              count(*) filter (where i.status not in ('PAID', 'REFUNDED', 'CANCELLED'))::int as outstanding_count,
              coalesce(sum(greatest(i.total_paise - i.refunded_amount_paise, 0))
                filter (where i.status not in ('PAID', 'REFUNDED', 'CANCELLED')), 0)::bigint as outstanding_amount_paise
            from bridge_service_invoices i
            join bridge_service_orders o on o.id = i.order_id
            where o.title_id = any(${titleIds}::text[])
              and i.currency = 'INR'
          `,
        ]).then(([serviceLedger, tvod, performance, licensingReceipts, allocations, invoices]) => ({
          serviceLedger,
          tvod: tvod[0] ?? {
            created_orders: 0, captured_orders: 0, refunded_orders: 0, failed_orders: 0,
            reconciliation_required_orders: 0, gross_amount_paise: 0, refunded_amount_paise: 0,
          },
          performance,
          licensingReceipts: licensingReceipts[0] ?? { receipt_count: 0, gross_amount_paise: 0, net_amount_paise: 0 },
          licensingAllocations: allocations,
          serviceInvoices: invoices[0] ?? { invoice_count: 0, outstanding_count: 0, outstanding_amount_paise: 0 },
        }))
      : null;

    const titleStatuses = new Map<string, number>();
    for (const title of titles) titleStatuses.set(title.status, (titleStatuses.get(title.status) ?? 0) + 1);

    return {
      organizationName: actor.organizationName,
      membershipRole: actor.membershipRole ?? null,
      permissions: {
        canReadFinance,
        canReadLicensing,
        canReadProduction,
        canReadServices,
      },
      portfolio: {
        totalTitles: titles.length,
        titleStatuses: [...titleStatuses].map(([status, count]) => ({ status, count })),
        titles: titles.map((title) => ({
          ...title,
          updated_at: iso(title.updated_at),
        })),
      },
      production: {
        projects: projects.map((row) => ({
          ...row,
          updated_at: iso(row.updated_at),
        })),
        milestones: milestones.map((row) => ({
          ...row,
          due_at: iso(row.due_at as DateValue),
          completed_at: iso(row.completed_at as DateValue),
        })),
        schedule: schedule.map((row) => ({
          ...row,
          starts_at: iso(row.starts_at as DateValue),
          ends_at: iso(row.ends_at as DateValue),
        })),
      },
      services: {
        catalog: serviceCatalog.map((item) => ({
          ...item,
          availability_verified_at: iso(item.availability_verified_at),
        })),
        requests: serviceRequests.map((row) => ({
          ...row,
          created_at: iso(row.created_at as DateValue),
          updated_at: iso(row.updated_at as DateValue),
        })),
        orders: serviceOrders.map((row) => ({
          ...row,
          created_at: iso(row.created_at as DateValue),
          updated_at: iso(row.updated_at as DateValue),
          paid_at: iso(row.paid_at as DateValue),
        })),
        quotes: serviceQuotes.map((row) => ({
          ...row,
          created_at: iso(row.created_at as DateValue),
          expires_at: iso(row.expires_at as DateValue),
          accepted_at: iso(row.accepted_at as DateValue),
          paid_at: iso(row.paid_at as DateValue),
        })),
      },
      assetsDelivery: {
        assets: assetSummary,
        jobs: deliverySummary,
      },
      licensing,
      finance,
      notifications: notifications.map((row) => ({
        ...row,
        read_at: iso(row.read_at as DateValue),
        created_at: iso(row.created_at as DateValue),
      })),
      sourceAsOf: new Date().toISOString(),
    };
  });
