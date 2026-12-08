import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

export type StudioMember = {
  userId: string;
  displayName: string;
  email: string;
  accountType: string;
  membershipRole: string;
  status: string;
  createdAt: string;
  organizationId?: string;
  organizationName?: string;
};

export const listStudioMembers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ members: StudioMember[] }> => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();

    if (actor.internalRole === "super_admin") {
      assertPermission(actor, "studios.read");
      const rows = await sql<{
        organization_id: string;
        organization_name: string;
        user_id: string;
        display_name: string;
        email: string;
        account_type: string;
        membership_role: string;
        status: string;
        created_at: string | Date;
      }>`
        select o.id::text as organization_id, o.legal_name as organization_name,
          p.user_id, p.display_name, p.email, p.account_type,
          m.membership_role, m.status, m.created_at
        from bridge_organization_memberships m
        join bridge_organizations o on o.id = m.organization_id
        join bridge_profiles p on p.user_id = m.user_id
        where m.status in ('active', 'suspended')
        order by o.legal_name, case m.membership_role
          when 'owner' then 0 when 'admin' then 1 when 'producer' then 2
          when 'dit' then 3 else 4 end, p.display_name, p.email
        limit 1000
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
          organizationId: row.organization_id,
          organizationName: row.organization_name,
        })),
      };
    }

    if (actor.internalRole || actor.accountType !== "studio") {
      throw new Error("Studio account required");
    }
    if (!actor.organizationId) throw new Error("Studio organization membership required");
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

const membershipInput = z.object({
  organizationId: z.string().uuid(),
  userId: z.string().min(1).max(160),
  membershipRole: z.enum(["owner", "admin", "member", "producer", "dit"]),
  status: z.enum(["active", "suspended"]),
});

/** Founder-only organization membership management, with last-owner protection and audit. */
export const updateStudioMembership = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(membershipInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "studios.manage");
    if (actor.internalRole !== "super_admin") throw new Error("Founder Super Admin required");

    const db = await getSql();
    return db.transaction(async (tx) => {
      const [org] = await tx<{ id: string; legal_name: string }>`
        select id, legal_name from bridge_organizations
        where id = ${data.organizationId}::uuid for update
      `;
      if (!org) throw new Error("Studio organization not found");
      const [profile] = await tx<{ account_type: string }>`
        select account_type from bridge_profiles where user_id = ${data.userId} for update
      `;
      if (!profile || profile.account_type !== "studio") throw new Error("Membership target must be a Studio account");
      const [current] = await tx<{ membership_role: string; status: string }>`
        select membership_role, status from bridge_organization_memberships
        where organization_id = ${data.organizationId}::uuid and user_id = ${data.userId}
        for update
      `;
      if (!current) throw new Error("Studio membership not found");

      if (current.membership_role === "owner" && current.status === "active" &&
          (data.membershipRole !== "owner" || data.status !== "active")) {
        const [otherOwners] = await tx<{ count: number }>`
          select count(*)::int as count from bridge_organization_memberships
          where organization_id = ${data.organizationId}::uuid
            and user_id <> ${data.userId}
            and membership_role = 'owner' and status = 'active'
        `;
        if (Number(otherOwners?.count ?? 0) < 1) {
          throw new Error("Cannot suspend or demote the last active Studio owner");
        }
      }

      await tx`
        update bridge_organization_memberships
        set membership_role = ${data.membershipRole}, status = ${data.status}, updated_at = now()
        where organization_id = ${data.organizationId}::uuid and user_id = ${data.userId}
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.membership_updated",
        entityType: "bridge_organization_membership",
        entityId: data.userId,
        metadata: {
          organizationId: data.organizationId,
          organizationName: org.legal_name,
          fromRole: current.membership_role,
          fromStatus: current.status,
          toRole: data.membershipRole,
          toStatus: data.status,
        },
      }, tx);
      return { ok: true };
    });
  });
