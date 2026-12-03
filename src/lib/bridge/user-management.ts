import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { authMiddleware } from "@/lib/auth/middleware";
import { assertAal2BearerToken } from "@/lib/auth/assurance";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "./env";
import { writeAudit } from "./audit";
import { requireVerifiedActor } from "./session";
import { isExistingSuperAdminIdentity, isFounderSuperAdminIdentity } from "./rbac";
import { assertNotDevUser } from "./guards";
import { assertFounderSuperAdminClaim, assertInternalRoleChange, assertOrganizationMembershipChange } from "./user-management-policy";

const roleSchema = z.enum(["admin", "qc_reviewer", "legal_reviewer", "finance", "viewer", "super_admin"]);
const pageInput = z.object({
  query: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(10000).default(0),
});


async function requireSuperAdmin(userId: string, bearerToken?: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
  assertAal2BearerToken(bearerToken);
  return actor;
}

function isProtectedSuperAdmin(target: {
  user_id: string;
  email: string;
  email_verified: boolean;
}) {
  return isFounderSuperAdminIdentity({
    userId: target.user_id,
    email: target.email,
    emailVerified: target.email_verified,
  }) || isExistingSuperAdminIdentity({
    userId: target.user_id,
    email: target.email,
    emailVerified: target.email_verified,
  });
}


/**
 * The founder's Super Admin capability is not granted by a database migration.
 * This one-time self-claim requires the exact verified founder Studio profile
 * and a server-verified AAL2 bearer token. It never changes account_type,
 * Studio membership, organization ownership, or title ownership.
 */
export const claimFounderSuperAdmin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({}))
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    assertAal2BearerToken(context.bearerToken);

    const actor = await requireVerifiedActor(context.userId);
    const founderIdentity = isFounderSuperAdminIdentity({
      userId: actor.userId,
      email: actor.email,
      emailVerified: actor.emailVerified,
    });
    assertFounderSuperAdminClaim({
      founderIdentity,
      accountType: actor.accountType,
      emailVerified: actor.emailVerified,
      currentRole: actor.internalRole,
      aal2Verified: true,
    });

    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const founderRows = await tx<{
        user_id: string;
        email: string;
        account_type: string;
        email_verified: boolean;
        internal_role: string | null;
      }>`
        select user_id, email, account_type, email_verified, internal_role
        from bridge_profiles
        where user_id = ${actor.userId}
          and lower(trim(email)) = 'abijithasokan@crayonspictures.com'
          and account_type = 'studio'
          and email_verified = true
        for update
      `;
      if (founderRows.length !== 1) {
        throw new Error("The configured verified founder Studio profile could not be uniquely confirmed");
      }

      const founder = founderRows[0];
      const founderIsConfiguredIdentity = isFounderSuperAdminIdentity({
        userId: founder.user_id,
        email: founder.email,
        emailVerified: founder.email_verified,
      });
      assertFounderSuperAdminClaim({
        founderIdentity: founderIsConfiguredIdentity,
        accountType: founder.account_type,
        emailVerified: founder.email_verified,
        currentRole: founder.internal_role,
        aal2Verified: true,
      });

      const existingAdmins = await tx<{
        user_id: string;
        email: string;
        email_verified: boolean;
        internal_role: string | null;
      }>`
        select user_id, email, email_verified, internal_role
        from bridge_profiles
        where lower(trim(email)) = 'picturecrayons@gmail.com'
          and internal_role = 'super_admin'
          and email_verified = true
        for update
      `;
      if (
        existingAdmins.length !== 1 ||
        !isExistingSuperAdminIdentity({
          userId: existingAdmins[0]?.user_id ?? "",
          email: existingAdmins[0]?.email ?? "",
          emailVerified: existingAdmins[0]?.email_verified ?? false,
        })
      ) {
        throw new Error("The existing verified Super Admin identity could not be uniquely confirmed");
      }

      if (founder.internal_role === "super_admin") {
        return { ok: true, alreadyActive: true, accountType: "studio" as const };
      }

      const updated = await tx<{ user_id: string }>`
        update bridge_profiles
        set internal_role = 'super_admin', updated_at = now()
        where user_id = ${founder.user_id}
          and lower(trim(email)) = 'abijithasokan@crayonspictures.com'
          and account_type = 'studio'
          and email_verified = true
          and internal_role is null
        returning user_id
      `;
      if (updated.length !== 1 || updated[0]?.user_id !== founder.user_id) {
        throw new Error("Founder Super Admin claim was not applied to the exact verified Studio profile");
      }

      await writeAudit({
        actorUserId: founder.user_id,
        action: "user.internal_role.granted",
        entityType: "bridge_profile",
        entityId: founder.user_id,
        metadata: {
          previousRole: null,
          nextRole: "super_admin",
          targetEmail: "abijithasokan@crayonspictures.com",
          source: "founder_aal2_self_claim",
          actorType: "FOUNDER_AAL2_SELF_CLAIM",
          accountTypePreserved: "studio",
          organizationAndTitleOwnershipPreserved: true,
          existingSuperAdminPreserved: "picturecrayons@gmail.com",
        },
      }, tx);

      const preservedAdmin = await tx<{ user_id: string; email: string; email_verified: boolean; internal_role: string | null }>`
        select user_id, email, email_verified, internal_role
        from bridge_profiles
        where user_id = ${existingAdmins[0].user_id}
          and lower(trim(email)) = 'picturecrayons@gmail.com'
          and email_verified = true
          and internal_role = 'super_admin'
        limit 1
      `;
      if (
        preservedAdmin.length !== 1 ||
        !isExistingSuperAdminIdentity({
          userId: preservedAdmin[0]?.user_id ?? "",
          email: preservedAdmin[0]?.email ?? "",
          emailVerified: preservedAdmin[0]?.email_verified ?? false,
        })
      ) {
        throw new Error("Existing Super Admin preservation verification failed");
      }

      return { ok: true, alreadyActive: false, accountType: "studio" as const };
    });
  });

export const listBridgeUsers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(pageInput)
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context.userId, context.bearerToken);
    const sql = await getSql();
    const term = data.query ? `%${data.query.toLowerCase()}%` : null;
    const rows = await sql<{
      user_id: string;
      email: string;
      display_name: string;
      account_type: string;
      email_verified: boolean;
      internal_role: string | null;
      organization_id: string | null;
      organization_name: string | null;
      profile_organization_name: string | null;
      membership_role: string | null;
      membership_status: string | null;
      auth_user_id: string | null;
      banned_until: string | null;
      created_at: string;
      updated_at: string;
    }>`
      select bp.user_id, bp.email, bp.display_name, bp.account_type,
             bp.email_verified, bp.internal_role,
             coalesce(o.id, bp.organization_id)::text as organization_id,
             coalesce(o.legal_name, bp.organization_name) as organization_name,
             bp.organization_name as profile_organization_name,
             m.membership_role, m.status as membership_status,
             l.auth_user_id::text as auth_user_id, au.banned_until,
             bp.created_at, bp.updated_at
      from bridge_profiles bp
      left join lateral (
        select membership_role, status, organization_id
        from bridge_organization_memberships
        where user_id = bp.user_id
          and status in ('active','suspended','invited')
        order by
          case when status = 'active' then 0 when status = 'invited' then 1 else 2 end,
          case when membership_role = 'owner' then 0 else 1 end,
          created_at asc
        limit 1
      ) m on true
      left join bridge_organizations o on o.id = m.organization_id
      left join bridge_loop_identity_links l on l.bridge_user_id = bp.user_id
      left join auth.users au on au.id = l.auth_user_id
      where (${term}::text is null
        or lower(bp.email) like ${term}
        or lower(bp.display_name) like ${term}
        or bp.user_id ilike ${term})
      order by bp.created_at desc
      limit ${data.limit} offset ${data.offset}
    `;
    const countRows = await sql<{ total: number }>`
      select count(*)::int as total from bridge_profiles bp
      where (${term}::text is null
        or lower(bp.email) like ${term}
        or lower(bp.display_name) like ${term}
        or bp.user_id ilike ${term})
    `;
    return {
      users: rows.map((r) => ({
        userId: r.user_id,
        email: r.email,
        displayName: r.display_name,
        accountType: r.account_type,
        emailVerified: r.email_verified,
        internalRole: r.internal_role,
        canBeSuperAdmin: isProtectedSuperAdmin({ user_id: r.user_id, email: r.email, email_verified: r.email_verified }),
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        membershipRole: r.membership_role,
        membershipStatus: r.membership_status,
        linkedAuthIdentity: Boolean(r.auth_user_id),
        suspended: Boolean(r.banned_until && new Date(r.banned_until).getTime() > Date.now()),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
      total: countRows[0]?.total ?? 0,
      limit: data.limit,
      offset: data.offset,
    };
  });

const roleInput = z.object({
  targetUserId: z.string().min(1).max(200),
  role: roleSchema.nullable(),
});

export const setBridgeInternalRole = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(roleInput)
  .handler(async ({ context, data }) => {
    const actor = await requireSuperAdmin(context.userId, context.bearerToken);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{
        user_id: string; email: string; account_type: string; email_verified: boolean;
        internal_role: string | null;
      }>`
        select user_id, email, account_type, email_verified, internal_role
        from bridge_profiles where user_id = ${data.targetUserId} for update
      `;
      const target = rows[0];
      if (!target) throw new Error("User not found");
      const count = target.internal_role === "super_admin" && data.role !== "super_admin"
        ? await tx<{ total: number }>`
            select count(*)::int as total from bridge_profiles
            where internal_role = 'super_admin' and email_verified = true
          `
        : [{ total: 0 }];
      assertInternalRoleChange({
        actorUserId: actor.userId,
        targetUserId: target.user_id,
        targetEmailVerified: target.email_verified,
        currentRole: target.internal_role,
        nextRole: data.role,
        protectedSuperAdmin: isProtectedSuperAdmin(target),
        verifiedSuperAdminCount: count[0]?.total ?? 0,
      });
      await tx`
        update bridge_profiles
        set internal_role = ${data.role}, updated_at = now()
        where user_id = ${target.user_id}
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: data.role ? "user.internal_role.granted" : "user.internal_role.revoked",
        entityType: "bridge_profile",
        entityId: target.user_id,
        metadata: { previousRole: target.internal_role, nextRole: data.role, targetEmail: target.email },
      }, tx);
      return { ok: true, userId: target.user_id, role: data.role };
    });
  });

const membershipInput = z.object({
  targetUserId: z.string().min(1).max(200),
  organizationId: z.string().uuid(),
  status: z.enum(["active", "suspended", "removed"]),
});

export const setBridgeOrganizationMembership = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(membershipInput)
  .handler(async ({ context, data }) => {
    const actor = await requireSuperAdmin(context.userId, context.bearerToken);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ membership_role: string; status: string; membership_id: string | null }>`
        select membership_role, status, null::text as membership_id
        from bridge_organization_memberships
        where user_id = ${data.targetUserId} and organization_id = ${data.organizationId}::uuid
        for update
      `;
      const membership = rows[0];
      if (!membership) throw new Error("Organization membership not found");
      assertOrganizationMembershipChange(membership.membership_role, data.status);
      await tx`
        update bridge_organization_memberships
        set status = ${data.status}, updated_at = now()
        where user_id = ${data.targetUserId} and organization_id = ${data.organizationId}::uuid
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "organization.membership.status_changed",
        entityType: "bridge_organization_membership",
        entityId: data.targetUserId,
        metadata: { organizationId: data.organizationId, previousStatus: membership.status, nextStatus: data.status },
      }, tx);
      return { ok: true, status: data.status };
    });
  });

const suspensionInput = z.object({
  targetUserId: z.string().min(1).max(200),
  suspended: z.boolean(),
  reason: z.string().trim().min(5).max(500),
});

export const setBridgeAccountSuspension = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(suspensionInput)
  .handler(async ({ context, data }) => {
    const actor = await requireSuperAdmin(context.userId, context.bearerToken);
    if (data.targetUserId === actor.userId) throw new Error("You cannot suspend your own account");
    const sql = await getSql();
    const rows = await sql<{ email: string; internal_role: string | null; auth_user_id: string | null }>`
      select bp.email, bp.internal_role, l.auth_user_id::text as auth_user_id
      from bridge_profiles bp
      left join bridge_loop_identity_links l on l.bridge_user_id = bp.user_id
      where bp.user_id = ${data.targetUserId}
      limit 1
    `;
    const target = rows[0];
    if (!target) throw new Error("User not found");
    if (target.internal_role === "super_admin") throw new Error("Super Admin accounts cannot be suspended from this panel");
    if (!target.auth_user_id) throw new Error("A verified Bridge↔Loop Auth identity link is required before account suspension");
    const url = bridgeEnv.supabaseUrl();
    const serviceKey = bridgeEnv.supabaseService();
    if (!url || !serviceKey) throw new Error("Server-side Supabase Auth Admin is not configured");
    const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    await writeAudit({
      actorUserId: actor.userId,
      action: data.suspended ? "user.account.suspension_requested" : "user.account.restoration_requested",
      entityType: "bridge_profile",
      entityId: data.targetUserId,
      metadata: { reason: data.reason, targetEmail: target.email },
    });
    const { error } = await supabase.auth.admin.updateUserById(target.auth_user_id, {
      ban_duration: data.suspended ? "876000h" : "none",
    });
    if (error) throw new Error("Supabase Auth account status update failed");
    await writeAudit({
      actorUserId: actor.userId,
      action: data.suspended ? "user.account.suspended" : "user.account.restored",
      entityType: "bridge_profile",
      entityId: data.targetUserId,
      metadata: { reason: data.reason, targetEmail: target.email, authUserId: target.auth_user_id },
    });
    return { ok: true, suspended: data.suspended };
  });
