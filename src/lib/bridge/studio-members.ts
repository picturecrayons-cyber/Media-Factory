import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { z } from "zod";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { canAssignStudioMembership, canRemoveStudioMembership } from "./rbac";
import { MEMBERSHIP_ROLES, type MembershipRole } from "./types";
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


const assignInput = z.object({
  email: z.string().trim().email().max(320),
  membershipRole: z.enum(MEMBERSHIP_ROLES),
  organizationId: z.string().uuid().optional(),
  confirm: z.literal(true),
});
const removeInput = z.object({
  userId: z.string().min(1).max(200),
  organizationId: z.string().uuid().optional(),
  confirm: z.literal(true),
});

async function resolveManager(contextUserId: string, organizationId?: string) {
  const actor = await requireVerifiedActor(contextUserId);
  if (actor.internalRole === "super_admin") {
    if (!organizationId) throw new Error("Organization required");
    return { actor, organizationId, actorRole: "owner" as MembershipRole };
  }
  if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId)
    throw new Error("Studio organization membership required");
  if (actor.membershipRole !== "owner" && actor.membershipRole !== "admin")
    throw new Error("Studio owner or admin membership required");
  return { actor, organizationId: actor.organizationId, actorRole: actor.membershipRole };
}

/**
 * Assign/change a studio membership. Owner-only for Admin/Owner grants;
 * Admin may assign producer/dit/member only; nobody changes their own role.
 * Explicit confirmation + audit; last active owner cannot be demoted.
 * Target must already have a verified Studio profile (no account creation).
 */
export const assignStudioMembership = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(assignInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, organizationId, actorRole } = await resolveManager(context.userId, data.organizationId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const targets = await tx<{ user_id: string; account_type: string; organization_id: string | null; email_verified: boolean }>`
        select user_id, account_type, organization_id, email_verified
        from bridge_profiles where lower(email) = lower(${data.email}) limit 1 for update`;
      const target = targets[0];
      if (!target) throw new Error("No Bridge profile for that email — ask them to sign up as Studio first");
      if (target.account_type !== "studio") throw new Error("Target profile is not a Studio account");
      if (!target.email_verified) throw new Error("Target email is not verified");
      if (target.organization_id && target.organization_id !== organizationId)
        throw new Error("Target already belongs to another studio organization");
      if (!canAssignStudioMembership(actorRole, data.membershipRole, target.user_id === actor.userId))
        throw new Error("Forbidden: only the studio Owner can grant Admin/Owner, and nobody can change their own role");
      const existing = await tx<{ membership_role: string; status: string }>`
        select membership_role, status from bridge_organization_memberships
        where organization_id = ${organizationId}::uuid and user_id = ${target.user_id} limit 1 for update`;
      if (existing[0]?.membership_role === "owner" && existing[0].status === "active" && data.membershipRole !== "owner") {
        const owners = await tx<{ count: number }>`
          select count(*)::int as count from bridge_organization_memberships
          where organization_id = ${organizationId}::uuid and membership_role = 'owner' and status = 'active'`;
        if (Number(owners[0]?.count ?? 0) <= 1) throw new Error("Cannot demote the last studio Owner");
      }
      const otherActive = await tx<{ organization_id: string }>`
        select organization_id from bridge_organization_memberships
        where user_id = ${target.user_id} and status = 'active' and organization_id <> ${organizationId}::uuid limit 1`;
      if (otherActive[0]) throw new Error("Target already has an active membership in another studio");
      if (existing[0]) {
        await tx`update bridge_organization_memberships
          set membership_role = ${data.membershipRole}, status = 'active'
          where organization_id = ${organizationId}::uuid and user_id = ${target.user_id}`;
      } else {
        await tx`insert into bridge_organization_memberships (organization_id, user_id, membership_role, status)
          values (${organizationId}::uuid, ${target.user_id}, ${data.membershipRole}, 'active')`;
      }
      await tx`update bridge_profiles set organization_id = ${organizationId}::uuid where user_id = ${target.user_id}`;
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.membership.assign",
        entityType: "bridge_organization",
        entityId: organizationId,
        metadata: { targetUserId: target.user_id, membershipRole: data.membershipRole, previousRole: existing[0]?.membership_role ?? null, actedAsRole: actor.internalRole ?? actorRole },
      }, tx);
      return { userId: target.user_id, membershipRole: data.membershipRole, status: "active" as const };
    });
  });

/** Remove = suspend (record preserved, never hard-deleted). Last-owner guard. */
export const removeStudioMembership = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(removeInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, organizationId, actorRole } = await resolveManager(context.userId, data.organizationId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ membership_role: string; status: string }>`
        select membership_role, status from bridge_organization_memberships
        where organization_id = ${organizationId}::uuid and user_id = ${data.userId} limit 1 for update`;
      const target = rows[0];
      if (!target) throw new Error("Membership not found");
      if (!canRemoveStudioMembership(actorRole, target.membership_role as MembershipRole, data.userId === actor.userId))
        throw new Error("Forbidden: only the studio Owner can remove Admin/Owner, and nobody can remove themselves");
      if (target.membership_role === "owner" && target.status === "active") {
        const owners = await tx<{ count: number }>`
          select count(*)::int as count from bridge_organization_memberships
          where organization_id = ${organizationId}::uuid and membership_role = 'owner' and status = 'active'`;
        if (Number(owners[0]?.count ?? 0) <= 1) throw new Error("Cannot remove the last studio Owner");
      }
      await tx`update bridge_organization_memberships set status = 'suspended'
        where organization_id = ${organizationId}::uuid and user_id = ${data.userId}`;
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.membership.remove",
        entityType: "bridge_organization",
        entityId: organizationId,
        metadata: { targetUserId: data.userId, membershipRole: target.membership_role, actedAsRole: actor.internalRole ?? actorRole },
      }, tx);
      return { userId: data.userId, status: "suspended" as const };
    });
  });
