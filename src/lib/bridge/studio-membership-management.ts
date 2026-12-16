import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";

const roleSchema = z.enum(["admin", "member", "producer", "dit"]);
const targetSchema = z.string().trim().min(8).max(160);
const reasonSchema = z.string().trim().min(8).max(1000);

async function requireStudioManager(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId) {
    throw new Error("Verified Studio organization membership required");
  }
  return actor;
}

async function lockAndAuthorizeManager(tx: Awaited<ReturnType<typeof getSql>>, actor: Awaited<ReturnType<typeof requireStudioManager>>, requiredPermission = "studio.members.manage_operational") {
  const organizations = await tx<{ id: string }>`select id from bridge_organizations where id = ${actor.organizationId}::uuid and status = 'active' for update`;
  if (!organizations[0]) throw new Error("Active Studio organization required");
  const rows = await tx<{ membership_role: string }>`
    select membership_role from bridge_organization_memberships
    where organization_id = ${actor.organizationId}::uuid
      and user_id = ${actor.userId} and status = 'active'
    for update
  `;
  const role = rows[0]?.membership_role;
  if (role !== "owner" && role !== "admin") throw new Error("Active Studio owner/admin membership required");
  if (role === "admin") {
    const grants = await tx<{ permission_key: string }>`select permission_key from bridge_studio_admin_permissions
      where organization_id = ${actor.organizationId}::uuid and user_id = ${actor.userId}
        and permission_key = ${requiredPermission} and revoked_at is null limit 1`;
    if (!grants[0]) throw new Error("Studio Admin has not been granted this permission by the Studio Owner");
  }
  return role;
}

const changeRoleInput = z.object({
  targetUserId: targetSchema,
  role: roleSchema,
  reason: reasonSchema,
  confirmation: z.string().trim().min(1).max(80),
});

export const updateStudioMemberRole = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(changeRoleInput)
  .handler(async ({ context, data }) => {
    const actor = await requireStudioManager(context.userId);
    if (data.confirmation !== "CONFIRM ROLE CHANGE") throw new Error("Explicit role-change confirmation is required");
    if (data.targetUserId === actor.userId) throw new Error("You cannot change your own Studio role");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const managerRole = await lockAndAuthorizeManager(tx, actor);
      const targets = await tx<{
        membership_role: string; status: string; account_type: string;
        internal_role: string | null; email_verified: boolean; profile_organization_id: string | null;
      }>`
        select m.membership_role, m.status, p.account_type, p.internal_role, p.email_verified,
          p.organization_id::text as profile_organization_id
        from bridge_organization_memberships m
        join bridge_profiles p on p.user_id = m.user_id
        where m.organization_id = ${actor.organizationId}::uuid and m.user_id = ${data.targetUserId}
        for update of m, p
      `;
      const target = targets[0];
      if (!target || target.status !== "active") throw new Error("Target must be an active member of this Studio organization");
      if (target.account_type !== "studio" || target.internal_role !== null || !target.email_verified ||
          target.profile_organization_id !== actor.organizationId) {
        throw new Error("Only a verified Studio account in this organization can receive Studio permissions");
      }
      if (target.membership_role === "owner") throw new Error("Ownership can only change through the ownership-transfer workflow");
      if (managerRole !== "owner" && (target.membership_role === "admin" || data.role === "admin")) {
        throw new Error("Only the Studio owner can manage Admin access");
      }
      if (target.membership_role === data.role) throw new Error("The member already has this role");
      await tx`
        update bridge_organization_memberships
        set membership_role = ${data.role}, updated_at = now()
        where organization_id = ${actor.organizationId}::uuid and user_id = ${data.targetUserId}
          and status = 'active' and membership_role <> 'owner'
      `;
      if (data.role !== "admin") {
        await tx`update bridge_studio_admin_permissions set revoked_at = now()
          where organization_id = ${actor.organizationId}::uuid and user_id = ${data.targetUserId}
            and revoked_at is null`;
      }
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.membership.role_changed",
        entityType: "bridge_organization_membership",
        entityId: data.targetUserId,
        metadata: { organizationId: actor.organizationId, fromRole: target.membership_role, toRole: data.role, reason: data.reason, confirmed: true },
      }, tx);
      return { ok: true };
    });
  });

const statusInput = z.object({
  targetUserId: targetSchema,
  status: z.enum(["suspended", "active", "removed"]),
  reason: reasonSchema,
  confirmation: z.string().trim().min(1).max(80),
});

export const updateStudioMemberStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(statusInput)
  .handler(async ({ context, data }) => {
    const actor = await requireStudioManager(context.userId);
    if (data.confirmation !== "CONFIRM ACCESS CHANGE") throw new Error("Explicit access-change confirmation is required");
    if (data.targetUserId === actor.userId) throw new Error("You cannot suspend, reactivate or remove your own account");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const managerRole = await lockAndAuthorizeManager(tx, actor);
      const targets = await tx<{
        membership_role: string; status: string; account_type: string;
        internal_role: string | null; email_verified: boolean; profile_organization_id: string | null;
      }>`
        select m.membership_role, m.status, p.account_type, p.internal_role, p.email_verified,
          p.organization_id::text as profile_organization_id
        from bridge_organization_memberships m
        join bridge_profiles p on p.user_id = m.user_id
        where m.organization_id = ${actor.organizationId}::uuid and m.user_id = ${data.targetUserId}
        for update of m, p
      `;
      const target = targets[0];
      if (!target) throw new Error("Target is not a member of this Studio organization");
      if (target.status === "removed") throw new Error("Removed memberships cannot be reactivated; use the approved invitation flow");
      if (target.account_type !== "studio" || target.internal_role !== null || !target.email_verified ||
          target.profile_organization_id !== actor.organizationId) {
        throw new Error("Only a verified Studio account in this organization can receive Studio permissions");
      }
      if (target.membership_role === "owner") throw new Error("The owner must transfer ownership before access can change");
      if (managerRole !== "owner" && target.membership_role === "admin") {
        throw new Error("Only the Studio owner can change Admin access");
      }
      if (target.status === data.status) throw new Error("The member already has this access status");
      await tx`
        update bridge_organization_memberships
        set status = ${data.status}, updated_at = now()
        where organization_id = ${actor.organizationId}::uuid and user_id = ${data.targetUserId}
          and membership_role <> 'owner'
      `;
      if (data.status !== "active") {
        await tx`update bridge_studio_admin_permissions set revoked_at = now()
          where organization_id = ${actor.organizationId}::uuid and user_id = ${data.targetUserId}
            and revoked_at is null`;
      }
      if (data.status === "removed") {
        await tx`
          update bridge_profiles
          set organization_id = null, organization_name = null, updated_at = now()
          where user_id = ${data.targetUserId}
            and organization_id = ${actor.organizationId}::uuid
        `;
      }
      await writeAudit({
        actorUserId: actor.userId,
        action: data.status === "removed" ? "studio.membership.removed" : data.status === "suspended" ? "studio.membership.suspended" : "studio.membership.reactivated",
        entityType: "bridge_organization_membership",
        entityId: data.targetUserId,
        metadata: { organizationId: actor.organizationId, fromStatus: target.status, toStatus: data.status, role: target.membership_role, reason: data.reason, confirmed: true },
      }, tx);
      return { ok: true };
    });
  });

const transferInput = z.object({
  targetUserId: targetSchema,
  reason: reasonSchema,
  confirmation: z.string().trim().min(20).max(240),
});

export const transferStudioOwnership = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(transferInput)
  .handler(async ({ context, data }) => {
    const actor = await requireStudioManager(context.userId);
    const expectedConfirmation = `TRANSFER OWNERSHIP TO ${data.targetUserId}`;
    if (data.confirmation !== expectedConfirmation) throw new Error("Type the exact ownership-transfer confirmation");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const managerRole = await lockAndAuthorizeManager(tx, actor);
      if (managerRole !== "owner") throw new Error("Only the current Studio owner can transfer ownership");
      if (data.targetUserId === actor.userId) throw new Error("Select another active Studio member");
      const targets = await tx<{
        membership_role: string; status: string; account_type: string;
        internal_role: string | null; email_verified: boolean; profile_organization_id: string | null;
      }>`
        select m.membership_role, m.status, p.account_type, p.internal_role, p.email_verified,
          p.organization_id::text as profile_organization_id
        from bridge_organization_memberships m
        join bridge_profiles p on p.user_id = m.user_id
        where m.organization_id = ${actor.organizationId}::uuid and m.user_id = ${data.targetUserId}
        for update of m, p
      `;
      const target = targets[0];
      if (!target || target.status !== "active") throw new Error("New owner must already be an active member of this Studio organization");
      if (target.account_type !== "studio" || target.internal_role !== null || !target.email_verified ||
          target.profile_organization_id !== actor.organizationId) {
        throw new Error("New owner must be a verified Studio account, not an internal Bridge reviewer");
      }
      const owners = await tx<{ count: number }>`
        select count(*)::int as count from bridge_organization_memberships
        where organization_id = ${actor.organizationId}::uuid and membership_role = 'owner' and status = 'active'
      `;
      if (owners[0]?.count !== 1) throw new Error("Ownership transfer blocked: expected exactly one active owner");
      const formerOwner = await tx`
        update bridge_organization_memberships
        set membership_role = 'admin', updated_at = now()
        where organization_id = ${actor.organizationId}::uuid and user_id = ${actor.userId}
          and membership_role = 'owner' and status = 'active'
        returning user_id
      `;
      const newOwner = await tx`
        update bridge_organization_memberships
        set membership_role = 'owner', updated_at = now()
        where organization_id = ${actor.organizationId}::uuid and user_id = ${data.targetUserId}
          and status = 'active' and membership_role <> 'owner'
        returning user_id
      `;
      if (formerOwner.length !== 1 || newOwner.length !== 1) {
        throw new Error("Ownership transfer did not update exactly one previous and one new owner");
      }
      await tx`update bridge_studio_admin_permissions set revoked_at = now()
        where organization_id = ${actor.organizationId}::uuid
          and user_id in (${actor.userId}, ${data.targetUserId}) and revoked_at is null`;
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.ownership.transferred",
        entityType: "bridge_organization",
        entityId: actor.organizationId,
        metadata: { organizationId: actor.organizationId, previousOwnerUserId: actor.userId, newOwnerUserId: data.targetUserId, reason: data.reason, explicitConfirmation: true },
      }, tx);
      return { ok: true };
    });
  });


const adminPermissionSchema = z.enum([
  "studio.members.manage_operational",
  "studio.invitations.manage_operational",
  "studio.production.assign",
  "studio.dit.assign",
]);
const adminPermissionInput = z.object({
  targetUserId: targetSchema,
  permission: adminPermissionSchema,
  enabled: z.boolean(),
  reason: reasonSchema,
  confirmation: z.literal("CONFIRM ADMIN PERMISSION CHANGE"),
});

export const setStudioAdminPermission = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(adminPermissionInput)
  .handler(async ({ context, data }) => {
    const actor = await requireStudioManager(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const role = await lockAndAuthorizeManager(tx, actor);
      if (role !== "owner") throw new Error("Only the Studio Owner can grant or revoke Studio Admin permissions");
      const targets = await tx<{ membership_role: string; status: string; account_type: string; internal_role: string | null; email_verified: boolean }>`select m.membership_role, m.status, p.account_type, p.internal_role, p.email_verified
        from bridge_organization_memberships m join bridge_profiles p on p.user_id = m.user_id
        where m.organization_id = ${actor.organizationId}::uuid and m.user_id = ${data.targetUserId}
        for update of m, p`;
      const target = targets[0];
      if (!target || target.membership_role !== "admin" || target.status !== "active" ||
          target.account_type !== "studio" || target.internal_role !== null || !target.email_verified) {
        throw new Error("Permissions can be granted only to a verified, active Studio Admin in this organization");
      }
      if (data.enabled) {
        await tx`insert into bridge_studio_admin_permissions
          (organization_id, user_id, permission_key, granted_by, granted_at, revoked_at)
          values (${actor.organizationId}::uuid, ${data.targetUserId}, ${data.permission}, ${actor.userId}, now(), null)
          on conflict (organization_id, user_id, permission_key) do update
          set granted_by = excluded.granted_by, granted_at = now(), revoked_at = null`;
      } else {
        await tx`update bridge_studio_admin_permissions set revoked_at = now()
          where organization_id = ${actor.organizationId}::uuid and user_id = ${data.targetUserId}
            and permission_key = ${data.permission} and revoked_at is null`;
      }
      await writeAudit({
        actorUserId: actor.userId,
        action: data.enabled ? "studio.admin_permission.granted" : "studio.admin_permission.revoked",
        entityType: "bridge_studio_admin_permission",
        entityId: data.targetUserId,
        metadata: { organizationId: actor.organizationId, permission: data.permission, reason: data.reason },
      }, tx);
      return { ok: true };
    });
  });
