import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";

const memberRole = z.enum(["admin", "member", "distributor_acquisitions", "distributor_licensing", "distributor_finance"]);

async function requireDistributorOrgAdmin(userId: string) {
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole || actor.accountType !== "distributor" || !actor.organizationId) {
    throw new Error("Distributor organization access required");
  }
  const sql = await getSql();
  const [membership] = await sql<{ membership_role: string }>`select m.membership_role
    from bridge_organization_memberships m join bridge_organizations o on o.id=m.organization_id
    where m.organization_id=${actor.organizationId}::uuid and m.user_id=${actor.userId}
      and m.status='active' and o.status='active' and o.organization_type='distributor'
    limit 1`;
  if (!membership || !["owner", "admin"].includes(membership.membership_role)) {
    throw new Error("Distributor organization owner or admin role required");
  }
  return { actor, sql };
}

export const listDistributorOrganizationMembers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "distributor" || !actor.organizationId) throw new Error("Distributor organization access required");
    const sql = await getSql();
    const rows = await sql<{
      user_id: string; display_name: string; email: string; membership_role: string; status: string;
    }>`select p.user_id,p.display_name,p.email,m.membership_role,m.status
      from bridge_organization_memberships m join bridge_profiles p on p.user_id=m.user_id
      join bridge_organizations o on o.id=m.organization_id
      where m.organization_id=${actor.organizationId}::uuid
        and o.organization_type='distributor' and o.status='active'
      order by case m.membership_role when 'owner' then 0 when 'admin' then 1 else 2 end,p.display_name`;
    return { members: rows };
  });

export const addDistributorOrganizationMember = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ userId: z.string().min(1).max(160), role: memberRole }))
  .handler(async ({ context, data }) => {
    const { actor, sql } = await requireDistributorOrgAdmin(context.userId);
    return sql.transaction(async (tx) => {
      const [target] = await tx<{ account_type: string; internal_role: string | null; organization_id: string | null }>`select account_type,internal_role,organization_id
        from bridge_profiles where user_id=${data.userId} for update`;
      if (!target || target.account_type !== "distributor" || target.internal_role) throw new Error("Target must be an external Distributor account");
      if (target.organization_id && target.organization_id !== actor.organizationId) throw new Error("Target already belongs to another organization");
      await tx`insert into bridge_organization_memberships
        (organization_id,user_id,membership_role,status,created_by)
        values (${actor.organizationId}::uuid,${data.userId},${data.role},'active',${actor.userId})
        on conflict (organization_id,user_id) do update
          set membership_role=excluded.membership_role,status='active',updated_at=now()`;
      await tx`update bridge_profiles set organization_id=${actor.organizationId}::uuid,updated_at=now()
        where user_id=${data.userId} and (organization_id is null or organization_id=${actor.organizationId}::uuid)`;
      await writeAudit({ actorUserId: actor.userId, action: "distributor.organization_member_added",
        entityType: "bridge_organization_membership", entityId: data.userId,
        metadata: { organizationId: actor.organizationId, role: data.role } }, tx);
      return { added: true };
    });
  });

export const removeDistributorOrganizationMember = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ userId: z.string().min(1).max(160), reason: z.string().trim().min(8).max(500) }))
  .handler(async ({ context, data }) => {
    const { actor, sql } = await requireDistributorOrgAdmin(context.userId);
    if (data.userId === actor.userId) throw new Error("An organization administrator cannot remove themselves");
    return sql.transaction(async (tx) => {
      const [member] = await tx<{ id: string; membership_role: string }>`select id,membership_role
        from bridge_organization_memberships where organization_id=${actor.organizationId}::uuid
          and user_id=${data.userId} and status='active' for update`;
      if (!member || member.membership_role === "owner") throw new Error("Active non-owner member not found");
      await tx`update bridge_organization_memberships set status='removed',updated_at=now()
        where id=${member.id}::uuid`;
      await tx`update bridge_profiles set organization_id=null,updated_at=now()
        where user_id=${data.userId} and organization_id=${actor.organizationId}::uuid`;
      await writeAudit({ actorUserId: actor.userId, action: "distributor.organization_member_removed",
        entityType: "bridge_organization_membership", entityId: data.userId,
        metadata: { organizationId: actor.organizationId, reason: data.reason } }, tx);
      return { removed: true };
    });
  });
