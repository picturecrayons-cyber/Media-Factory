import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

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
  .handler(async ({ context }): Promise<{ members: StudioMember[] }> => {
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


/** Existing Studio members can be assigned only non-privileged operational roles. */
export const updateStudioMemberAccess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    userId: z.string().min(8),
    membershipRole: z.enum(["producer", "dit"]),
    status: z.enum(["active", "suspended"]),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId) {
      throw new Error("Studio account required");
    }
    if (data.userId === actor.userId) throw new Error("You cannot change your own Studio membership here");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const managers = await tx<{ membership_role: string }>`select membership_role
        from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid
          and user_id=${actor.userId}
          and status='active'
        limit 1`;
      if (!["owner", "admin"].includes(managers[0]?.membership_role ?? "")) {
        throw new Error("Studio owner or admin permission required");
      }
      const target = await tx<{ membership_role: string }>`select membership_role
        from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid
          and user_id=${data.userId}
          and status in ('active','suspended')
        for update`;
      if (!target[0]) throw new Error("Studio member not found");
      if (["owner", "admin"].includes(target[0].membership_role)) {
        throw new Error("Owner and admin access cannot be changed through this member control");
      }
      await tx`update bridge_organization_memberships
        set membership_role=${data.membershipRole}, status=${data.status}
        where organization_id=${actor.organizationId}::uuid
          and user_id=${data.userId}`;
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.member_access.update",
        entityType: "bridge_organization_membership",
        entityId: data.userId,
        metadata: {
          organizationId: actor.organizationId,
          membershipRole: data.membershipRole,
          status: data.status,
        },
      }, tx);
    });
    return { updated: true };
  });
