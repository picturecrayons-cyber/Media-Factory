import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

export type StudioMember = {
  userId: string;
  displayName: string;
  email: string;
  accountType: string;
  membershipRole: string;
  status: string;
  createdAt: string;
  adminPermissions: string[];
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
    if (managerRole === "admin") {
      const grants = await sql<{ permission_key: string }>`select permission_key from bridge_studio_admin_permissions
        where organization_id = ${actor.organizationId}::uuid and user_id = ${actor.userId}
          and permission_key = any(${["studio.members.manage_operational", "studio.invitations.manage_operational"]}::text[]) and revoked_at is null limit 1`;
      if (!grants[0]) throw new Error("Studio Admin has not been granted member-management permission by the Owner");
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
    const permissionRows = await sql<{ user_id: string; permission_key: string }>`select user_id, permission_key
      from bridge_studio_admin_permissions where organization_id = ${actor.organizationId}::uuid
        and revoked_at is null`;
    return {
      members: rows.map((row) => ({
        userId: row.user_id,
        displayName: row.display_name,
        email: row.email,
        accountType: row.account_type,
        membershipRole: row.membership_role,
        status: row.status,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
        adminPermissions: permissionRows.filter((permission) => permission.user_id === row.user_id).map((permission) => permission.permission_key),
      })),
    };
  });
