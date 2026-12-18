import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

function studioOrg(actor: Awaited<ReturnType<typeof requireVerifiedActor>>) {
  if (actor.accountType !== "studio" || !actor.organizationId) {
    throw new Error("Verified Studio organization membership required");
  }
  return actor.organizationId;
}

/** Read-only production schedule scoped to the verified Studio organization and its owned titles. */
export const getStudioSchedule = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.read_own");
    const organizationId = studioOrg(actor);
    const sql = await getSql();
    const rows = await sql.query<{
      id: string;
      title_id: string;
      title_name: string;
      event_type: string;
      event_name: string;
      starts_at: string;
      ends_at: string;
      location: string | null;
      status: string;
    }>(
      `select e.id,e.title_id,t.name as title_name,e.event_type,e.event_name,
              e.starts_at,e.ends_at,e.location,e.status
         from public.bridge_production_schedule_events e
         join public.bridge_titles t on t.id=e.title_id
        where e.organization_id=$1
          and t.owner_organization_id=$1
        order by e.starts_at asc
        limit 200`,
      [organizationId],
    );
    return {
      events: rows.map((row) => ({
        ...row,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
      })),
    };
  });

/** Read-only Studio statements backed by verified statements and settlement evidence. */
export const getStudioStatements = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.read_own");
    const organizationId = studioOrg(actor);
    const sql = await getSql();
    const [lines, settlements] = await Promise.all([
      sql.query<{
        id: string;
        title_name: string;
        channel_name: string;
        period_start: string;
        period_end: string;
        currency: string;
        reported_gross_minor: number | string | null;
        adjustments_minor: number | string | null;
        net_amount_minor: number | string | null;
        statement_status: string;
        statement_reference: string | null;
        reconciled_at: string | null;
      }>(
        `select l.id,t.name as title_name,l.channel_name,l.period_start,l.period_end,l.currency,
                l.reported_gross_minor,l.adjustments_minor,l.net_amount_minor,
                l.statement_status,l.statement_reference,l.reconciled_at
           from public.bridge_channel_statement_lines l
           join public.bridge_titles t on t.id=l.title_id
          where t.owner_organization_id=$1
          order by l.period_end desc,l.created_at desc
          limit 200`,
        [organizationId],
      ),
      sql.query<{
        id: string;
        settlement_reference: string;
        settlement_period_start: string;
        settlement_period_end: string;
        amount_minor: number | string;
        currency: string;
        received_at: string | null;
        verification_status: string;
      }>(
        `select s.id,s.settlement_reference,s.settlement_period_start,s.settlement_period_end,
                s.amount_minor,s.currency,s.received_at,s.verification_status
           from public.bridge_channel_settlements s
          where s.verification_status='VERIFIED'
            and exists (
              select 1
                from public.bridge_channel_statements h
                join public.bridge_channel_statement_lines l
                  on l.statement_reference=h.statement_reference
                join public.bridge_titles t on t.id=l.title_id
               where h.channel_key=s.channel_key
                 and h.imported_by=$1
                 and t.owner_organization_id=$2
            )
          order by s.received_at desc nulls last
          limit 100`,
        [actor.userId, organizationId],
      ),
    ]);
    return {
      statementLines: lines.map((row) => ({
        ...row,
        grossMinor: Number(row.reported_gross_minor ?? 0),
        adjustmentsMinor: Number(row.adjustments_minor ?? 0),
        netMinor: Number(row.net_amount_minor ?? 0),
      })),
      verifiedSettlements: settlements.map((row) => ({
        ...row,
        amountMinor: Number(row.amount_minor ?? 0),
      })),
    };
  });
