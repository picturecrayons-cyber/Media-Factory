import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { studioMemberChangeBlockReason } from "./studio-members-policy";

export type StudioMember = {
  userId: string;
  displayName: string;
  email: string;
  accountType: string;
  membershipRole: string;
  status: string;
  createdAt: string;
};

/** Read-only roster, restricted to verified Studio owners/admins in their own organization. */
export const listStudioMembers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ members: StudioMember[]; managerRole: "owner" | "admin" }> => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "studio") {
      throw new Error("Studio account required");
    }
    if (!actor.organizationId) throw new Error("Studio organization membership required");
    const sql = await getSql();
    const managerRows = await sql<{ membership_role: string }>`
      select membership_role
      from bridge_organization_memberships
      where organization_id = ${actor.organizationId}::uuid
        and user_id = ${actor.userId}
        and status = 'active'
      limit 1
    `;
    const managerRole = managerRows[0]?.membership_role;
    if (managerRole !== "owner" && managerRole !== "admin") {
      throw new Error("Studio owner or admin membership required");
    }
    const rows = await sql<{
      user_id: string;
      display_name: string;
      email: string;
      account_type: string;
      membership_role: string;
      status: string;
      created_at: string | Date;
    }>`
      select p.user_id, p.display_name, p.email, p.account_type,
        m.membership_role, m.status, m.created_at
      from bridge_organization_memberships m
      join bridge_profiles p on p.user_id = m.user_id
      join bridge_organizations o on o.id = m.organization_id
      where m.organization_id = ${actor.organizationId}::uuid
        and m.status in ('active', 'suspended')
        and o.status = 'active'
      order by case m.membership_role
        when 'owner' then 0 when 'admin' then 1 when 'producer' then 2
        when 'dit' then 3 else 4 end, p.display_name, p.email
    `;
    return {
      managerRole,
      members: rows.map((row) => ({
        userId: row.user_id,
        displayName: row.display_name,
        email: row.email,
        accountType: row.account_type,
        membershipRole: row.membership_role,
        status: row.status,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      })),
    };
  });

const memberRole = z.enum(["admin", "producer", "dit", "member"]);
const memberStatus = z.enum(["active", "suspended", "removed"]);
const updateMemberInput = z.object({
  userId: z.string().min(1).max(200),
  membershipRole: memberRole.optional(),
  status: memberStatus.optional(),
}).refine((value) => value.membershipRole !== undefined || value.status !== undefined, "Select a membership change.");

/** Owner/admin member controls. All changes are organization-scoped and audited. */
export const updateStudioMember = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateMemberInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId) {
      throw new Error("Verified Studio organization access is required");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const managers = await tx<{ membership_role: string }>`
        select m.membership_role
        from bridge_organization_memberships m
        join bridge_organizations o on o.id = m.organization_id
        where m.organization_id = ${actor.organizationId}::uuid
          and m.user_id = ${actor.userId}
          and m.status = 'active'
          and o.status = 'active'
        limit 1
      `;
      const managerRole = managers[0]?.membership_role;
      if (managerRole !== "owner" && managerRole !== "admin") {
        throw new Error("Studio owner or admin membership required");
      }
      const targets = await tx<{ id: string; membership_role: string; status: string }>`
        select id, membership_role, status
        from bridge_organization_memberships
        where organization_id = ${actor.organizationId}::uuid
          and user_id = ${data.userId}
        for update
      `;
      const target = targets[0];
      if (!target) throw new Error("Member was not found in this Studio organization");
      const nextRole = data.membershipRole ?? target.membership_role;
      const nextStatus = data.status ?? target.status;
      const blocked = studioMemberChangeBlockReason({
        managerRole,
        targetRole: target.membership_role,
        actorUserId: actor.userId,
        targetUserId: data.userId,
        targetStatus: target.status,
        nextRole,
        nextStatus,
      });
      if (blocked) throw new Error(blocked);
      const [updated] = await tx<{ id: string; membership_role: string; status: string }>`
        update bridge_organization_memberships
        set membership_role = ${nextRole}, status = ${nextStatus}, updated_at = now()
        where id = ${target.id}::uuid
          and organization_id = ${actor.organizationId}::uuid
        returning id, membership_role, status
      `;
      if (!updated) throw new Error("Studio membership update failed");
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.membership.updated",
        entityType: "bridge_organization_membership",
        entityId: updated.id,
        metadata: {
          organizationId: actor.organizationId,
          targetUserId: data.userId,
          previousRole: target.membership_role,
          membershipRole: updated.membership_role,
          previousStatus: target.status,
          status: updated.status,
        },
      }, tx);
      return { userId: data.userId, membershipRole: updated.membership_role, status: updated.status };
    });
  });
