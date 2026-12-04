import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

export const listStudioProductionTimeline = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId) {
      throw new Error("Verified Studio organization access required");
    }
    const sql = await getSql();
    const membership = await sql<{ active: boolean }>`
      select exists (
        select 1 from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid
          and user_id=${actor.userId} and status='active'
      ) as active
    `;
    if (!membership[0]?.active) throw new Error("Active Studio membership required");
    const rows = await sql<{
      title_id: string; title_name: string; from_status: string | null;
      to_status: string; created_at: string | Date;
    }>`
      select e.title_id,t.name as title_name,e.from_status,e.to_status,e.created_at
      from bridge_title_events e
      join bridge_titles t on t.id=e.title_id
      where e.organization_id=${actor.organizationId}::uuid
        and t.owner_account_type='studio'
        and t.owner_organization_id=${actor.organizationId}::uuid
        and t.record_classification='PRODUCTION' and t.merged_into_title_id is null
      order by e.created_at desc limit 150
    `;
    return { events: rows.map(row=>({
      titleId:row.title_id,titleName:row.title_name,
      fromStatus:row.from_status,toStatus:row.to_status,
      createdAt:row.created_at instanceof Date?row.created_at.toISOString():String(row.created_at),
    })) };
  });
