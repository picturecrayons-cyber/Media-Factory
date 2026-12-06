import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { integrationStatus } from "./env";

type Row = Record<string, unknown>;
type ReadResult<T> = { rows: T[]; available: boolean };

async function readRows<T>(query: () => Promise<T[]>): Promise<ReadResult<T>> {
  try { return { rows: await query(), available: true }; }
  catch (error) {
    console.error("[bridge-admin] read-only panel unavailable", error instanceof Error ? error.message : "query failed");
    return { rows: [], available: false };
  }
}

/** Read-only Super Admin snapshot. Every panel uses the canonical Bridge database and existing tables. */
export const getSuperAdminControlCentre = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    assertPermission(actor, "audit.read");
    const sql = await getSql();

    const [team, organizations, buyers, submissions, concepts, services, internalInvites, studioInvites, serviceOrders, paymentSummary, notificationSummary, audit] = await Promise.all([
      readRows(() => sql<Row>`select user_id, display_name, email, account_type, internal_role, email_verified, organization_name from bridge_profiles order by updated_at desc limit 50`),
      readRows(() => sql<Row>`select o.id, o.legal_name, o.organization_type, o.status, count(m.id)::int as member_count from bridge_organizations o left join bridge_organization_memberships m on m.organization_id=o.id and m.status='active' group by o.id order by o.updated_at desc limit 50`),
      readRows(() => sql<Row>`select user_id, display_name, email, organization_name, email_verified from bridge_profiles where account_type='buyer' order by updated_at desc limit 50`),
      readRows(() => sql<Row>`select id, title_id, owner_user_id, submission_status, package_version, submitted_at from bridge_title_owner_submissions order by submitted_at desc nulls last limit 50`),
      readRows(() => sql<Row>`select id, title_id, curation_status, editorial_status, legal_status, payment_status, updated_at from bridge_story_concept_submissions order by updated_at desc limit 50`),
      readRows(() => sql<Row>`select id, requester_user_id, category, status, decision_required, assigned_team, created_at from bridge_service_requests order by created_at desc limit 50`),
      readRows(() => sql<Row>`select id, email, internal_role, expires_at, accepted_at from bridge_invites order by created_at desc limit 50`),
      readRows(() => sql<Row>`select id, email, membership_role, expires_at, accepted_at, revoked_at from bridge_studio_invites order by created_at desc limit 50`),
      readRows(() => sql<Row>`select id, status, amount_paise, created_at from bridge_service_orders order by created_at desc limit 50`),
      readRows(() => sql<Row>`select status, count(*)::int as record_count, coalesce(sum(amount_paise),0)::text as total_paise from bridge_payments group by status order by status`),
      readRows(() => sql<Row>`select status, count(*)::int as record_count, count(*) filter (where status='failed')::int as failed_attempts from bridge_notification_outbox group by status order by status`),
      readRows(() => sql<Row>`select id, action, entity_type, entity_id, actor_user_id, created_at from bridge_audit_logs order by created_at desc limit 30`),
    ]);

    const availability = {
      team: team.available, organizations: organizations.available, buyers: buyers.available,
      submissions: submissions.available, concepts: concepts.available, services: services.available,
      internalInvites: internalInvites.available, studioInvites: studioInvites.available,
      serviceOrders: serviceOrders.available, paymentSummary: paymentSummary.available,
      notificationSummary: notificationSummary.available, audit: audit.available,
    };
    return JSON.parse(JSON.stringify({
      team: team.rows, organizations: organizations.rows, buyers: buyers.rows,
      submissions: submissions.rows, concepts: concepts.rows, services: services.rows,
      internalInvites: internalInvites.rows, studioInvites: studioInvites.rows,
      serviceOrders: serviceOrders.rows, paymentSummary: paymentSummary.rows,
      notificationSummary: notificationSummary.rows, audit: audit.rows,
      availability, integrations: integrationStatus(),
    }, (_key, value) => typeof value === "bigint" ? value.toString() : value));
  });
