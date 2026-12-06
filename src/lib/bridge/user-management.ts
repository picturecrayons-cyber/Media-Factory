import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { authMiddleware } from "@/lib/auth/middleware";
import { assertAal2BearerToken } from "@/lib/auth/assurance";
import { getSql } from "@/lib/db";
import { bridgeEnv, integrationStatus } from "./env";
import { writeAudit } from "./audit";
import { requireVerifiedActor } from "./session";
import { isExistingSuperAdminIdentity, isFounderSuperAdminIdentity } from "./rbac";
import { assertNotDevUser } from "./guards";
import { assertInternalRoleChange, assertOrganizationMembershipChange } from "./user-management-policy";

const roleSchema = z.enum(["admin", "qc_reviewer", "legal_reviewer", "finance", "viewer", "super_admin"]);
const dateToIso = (value: string | Date) => value instanceof Date ? value.toISOString() : new Date(value).toISOString();
const pageInput = z.object({
  query: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(10000).default(0),
});


async function requireSuperAdmin(userId: string, bearerToken?: string, aal?: "aal1" | "aal2") {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId, aal);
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

export const listBridgeUsers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(pageInput)
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context.userId, context.bearerToken, context.aal);
    const sql = await getSql();
    const term = data.query ? `%${data.query.toLowerCase()}%` : null;
    const rows = await sql<{
      auth_user_id: string;
      bridge_user_id: string | null;
      email: string;
      display_name: string;
      account_type: string;
      email_verified: boolean;
      internal_role: string | null;
      organization_id: string | null;
      organization_name: string | null;
      membership_role: string | null;
      membership_status: string | null;
      linked_auth_identity: boolean;
      verification_status: string;
      banned_until: string | null;
      last_sign_in_at: string | null;
    }>`
      select
        au.id::text as auth_user_id,
        bp.user_id::text as bridge_user_id,
        coalesce(au.email, bp.email, '') as email,
        coalesce(bp.display_name, au.raw_user_meta_data->>'name', au.raw_user_meta_data->>'full_name', '') as display_name,
        coalesce(bp.account_type, 'loop_viewer') as account_type,
        (au.email_confirmed_at is not null) as email_verified,
        bp.internal_role,
        coalesce(o.id, bp.organization_id)::text as organization_id,
        coalesce(o.legal_name, bp.organization_name) as organization_name,
        m.membership_role,
        m.membership_status,
        (
          l.auth_user_id is not null
          and l.verified_at is not null
          and bp.email_verified is true
          and lower(coalesce(bp.email, '')) = lower(coalesce(au.email, ''))
          and au.email_confirmed_at is not null
        ) as linked_auth_identity,
        case
          when au.email_confirmed_at is null then 'AUTH_EMAIL_UNVERIFIED'
          when bp.user_id is null then 'AUTH_ONLY_UNLINKED'
          when l.auth_user_id is null then 'PROFILE_UNLINKED'
          when l.verified_at is null
            or bp.email_verified is not true
            or lower(coalesce(bp.email, '')) <> lower(coalesce(au.email, ''))
            then 'REVIEW_REQUIRED'
          else 'VERIFIED'
        end as verification_status,
        au.banned_until,
        au.last_sign_in_at
      from auth.users au
      left join bridge_loop_identity_links l on l.auth_user_id = au.id
      left join bridge_profiles bp on bp.user_id = coalesce(l.bridge_user_id, au.id::text)
      left join lateral (
        select membership.membership_role, membership.status as membership_status, membership.organization_id
        from bridge_organization_memberships membership
        where membership.user_id = bp.user_id
          and membership.status in ('active','suspended','invited')
        order by
          case membership.status when 'active' then 0 when 'suspended' then 1 else 2 end,
          membership.created_at desc,
          membership.organization_id asc
        limit 1
      ) m on true
      left join bridge_organizations o on o.id = m.organization_id
      where (${term}::text is null
        or lower(coalesce(au.email, bp.email, '')) like ${term}
        or lower(coalesce(bp.display_name, au.raw_user_meta_data->>'name', '')) like ${term}
        or au.id::text ilike ${term}
        or bp.user_id::text ilike ${term})
      order by au.created_at desc, au.id
      limit ${data.limit} offset ${data.offset}
    `;
    const countRows = await sql<{ total: number }>`
      select count(*)::int as total
      from auth.users au
      left join bridge_loop_identity_links l on l.auth_user_id = au.id
      left join bridge_profiles bp on bp.user_id = coalesce(l.bridge_user_id, au.id::text)
      where (${term}::text is null
        or lower(coalesce(au.email, bp.email, '')) like ${term}
        or lower(coalesce(bp.display_name, au.raw_user_meta_data->>'name', '')) like ${term}
        or au.id::text ilike ${term}
        or bp.user_id::text ilike ${term})
    `;
    return {
      users: rows.map((r) => ({
        userId: r.bridge_user_id ?? r.auth_user_id,
        authUserId: r.auth_user_id,
        email: r.email,
        displayName: r.display_name,
        accountType: r.account_type,
        emailVerified: r.email_verified,
        verificationStatus: r.verification_status,
        internalRole: r.internal_role,
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        membershipRole: r.membership_role,
        membershipStatus: r.membership_status,
        linkedAuthIdentity: r.linked_auth_identity,
        suspended: Boolean(r.banned_until && new Date(r.banned_until).getTime() > Date.now()),
        lastSignInAt: r.last_sign_in_at,
      })),
      total: countRows[0]?.total ?? 0,
      limit: data.limit,
      offset: data.offset,
      authority: "CRAYONS_BRIDGE",
      readOnly: true,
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
    const actor = await requireSuperAdmin(context.userId, context.bearerToken, context.aal);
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
    const actor = await requireSuperAdmin(context.userId, context.bearerToken, context.aal);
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
    const actor = await requireSuperAdmin(context.userId, context.bearerToken, context.aal);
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


const organizationListInput = z.object({
  query: z.string().trim().max(120).optional(),
});

export const listBridgeOrganizations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(organizationListInput)
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context.userId, context.bearerToken, context.aal);
    const sql = await getSql();
    const term = data.query ? `%${data.query.toLowerCase()}%` : null;
    const rows = await sql<{
      id: string;
      legal_name: string;
      organization_type: string;
      status: string;
      created_at: string | Date;
      active_members: number;
      title_count: number;
      members: Array<{
        userId: string;
        email: string;
        displayName: string;
        membershipRole: string;
        status: string;
      }>;
    }>`
      select
        o.id::text as id,
        o.legal_name,
        o.organization_type,
        o.status,
        o.created_at,
        (
          select count(*)::int
          from bridge_organization_memberships m
          where m.organization_id = o.id and m.status = 'active'
        ) as active_members,
        (
          select count(*)::int
          from bridge_titles t
          where t.owner_organization_id = o.id
        ) as title_count,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'userId', p.user_id,
            'email', p.email,
            'displayName', p.display_name,
            'membershipRole', m.membership_role,
            'status', m.status
          ) order by case m.membership_role when 'owner' then 0 when 'admin' then 1 else 2 end, p.email)
          from bridge_organization_memberships m
          join bridge_profiles p on p.user_id = m.user_id
          where m.organization_id = o.id
            and m.status <> 'removed'
        ), '[]'::jsonb) as members
      from bridge_organizations o
      where (${term}::text is null or lower(o.legal_name) like ${term})
      order by o.legal_name, o.id
      limit 100
    `;
    return {
      organizations: rows.map((row) => ({
        id: row.id,
        legalName: row.legal_name,
        organizationType: row.organization_type,
        status: row.status,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
        activeMembers: Number(row.active_members),
        titleCount: Number(row.title_count),
        members: row.members ?? [],
      })),
      authority: "CRAYONS_BRIDGE",
      readOnly: true,
    };
  });


export const listBridgeOwnerSubmissions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ limit: z.number().int().min(1).max(100).default(100) }))
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context.userId, context.bearerToken, context.aal);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      owner_user_id: string;
      owner_email: string | null;
      owner_name: string | null;
      owner_organization_id: string | null;
      organization_name: string | null;
      submission_status: string;
      submitted_at: string | Date | null;
      package_version: number;
      created_at: string | Date;
      updated_at: string | Date;
      event_count: number;
      latest_action: string | null;
      latest_event_at: string | Date | null;
    }>`
      select
        s.id,s.title_id,t.name as title_name,s.owner_user_id,
        p.email as owner_email,p.display_name as owner_name,
        s.owner_organization_id::text as owner_organization_id,
        o.legal_name as organization_name,
        s.submission_status,s.submitted_at,s.package_version,s.created_at,s.updated_at,
        (select count(*)::int from bridge_owner_submission_events e where e.submission_id=s.id) as event_count,
        (select e.action from bridge_owner_submission_events e where e.submission_id=s.id order by e.created_at desc,e.id desc limit 1) as latest_action,
        (select e.created_at from bridge_owner_submission_events e where e.submission_id=s.id order by e.created_at desc,e.id desc limit 1) as latest_event_at
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id=s.title_id
      left join bridge_profiles p on p.user_id=s.owner_user_id
      left join bridge_organizations o on o.id=s.owner_organization_id
      order by coalesce(s.submitted_at,s.updated_at) desc,s.id
      limit ${data.limit}
    `;
    return {
      submissions: rows.map((row) => ({
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        ownerUserId: row.owner_user_id,
        ownerEmail: row.owner_email,
        ownerName: row.owner_name,
        ownerOrganizationId: row.owner_organization_id,
        organizationName: row.organization_name,
        status: row.submission_status,
        submittedAt: row.submitted_at ? dateToIso(row.submitted_at) : null,
        packageVersion: row.package_version,
        createdAt: dateToIso(row.created_at),
        updatedAt: dateToIso(row.updated_at),
        eventCount: Number(row.event_count),
        latestAction: row.latest_action,
        latestEventAt: row.latest_event_at ? dateToIso(row.latest_event_at) : null,
      })),
      authority: "CRAYONS_BRIDGE",
      readOnly: true,
    };
  });

export const listBridgeServiceRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({
    status: z.string().trim().max(80).optional(),
    limit: z.number().int().min(1).max(100).default(100),
  }))
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context.userId, context.bearerToken, context.aal);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      requester_user_id: string;
      requester_email: string | null;
      requester_name: string | null;
      requester_account_type: string;
      organization_name: string | null;
      title_id: string;
      title_name: string;
      category: string;
      description: string;
      status: string;
      assigned_team: string;
      decision_required: boolean;
      order_id: string | null;
      order_status: string | null;
      amount_paise: number | null;
      created_at: string | Date;
      updated_at: string | Date;
    }>`
      select
        r.id::text as id,r.requester_user_id,p.email as requester_email,p.display_name as requester_name,
        r.requester_account_type,o.legal_name as organization_name,
        r.title_id,t.name as title_name,r.category,r.description,r.status,
        r.assigned_team,r.decision_required,r.order_id::text as order_id,
        so.status as order_status,so.amount_paise,r.created_at,r.updated_at
      from bridge_service_requests r
      join bridge_titles t on t.id=r.title_id
      left join bridge_profiles p on p.user_id=r.requester_user_id
      left join bridge_organizations o on o.id=r.organization_id
      left join bridge_service_orders so on so.id=r.order_id
      where (${data.status ?? null}::text is null or r.status=${data.status ?? null})
      order by r.created_at desc,r.id
      limit ${data.limit}
    `;
    return {
      requests: rows.map((row) => ({
        id: row.id,
        requesterUserId: row.requester_user_id,
        requesterEmail: row.requester_email,
        requesterName: row.requester_name,
        requesterAccountType: row.requester_account_type,
        organizationName: row.organization_name,
        titleId: row.title_id,
        titleName: row.title_name,
        category: row.category,
        description: row.description,
        status: row.status,
        assignedTeam: row.assigned_team,
        decisionRequired: row.decision_required,
        orderId: row.order_id,
        orderStatus: row.order_status,
        amountPaise: row.amount_paise === null ? null : Number(row.amount_paise),
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
      })),
      authority: "CRAYONS_BRIDGE",
      readOnly: true,
    };
  });

export const getBridgeIntegrationStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireSuperAdmin(context.userId, context.bearerToken, context.aal);
    return {
      integrations: integrationStatus(),
      identityBinding: {
        internalRole: actor.internalRole,
        accountType: actor.accountType,
        emailVerified: actor.emailVerified,
        founderIdentityBound: isFounderSuperAdminIdentity({
          userId: actor.userId,
          email: actor.email,
          emailVerified: actor.emailVerified,
        }),
        existingSuperAdminIdentityBound: isExistingSuperAdminIdentity({
          userId: actor.userId,
          email: actor.email,
          emailVerified: actor.emailVerified,
        }),
        organizationLinked: Boolean(actor.organizationId),
      },
      checkedAt: new Date().toISOString(),
      authority: "CRAYONS_BRIDGE",
      readOnly: true,
    };
  });


export const listBridgeBuyerWorkspace = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ query: z.string().trim().max(120).optional() }))
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context.userId, context.bearerToken, context.aal);
    const sql = await getSql();
    const term = data.query ? `%${data.query.toLowerCase()}%` : null;
    const rows = await sql<{
      user_id: string;
      email: string;
      display_name: string;
      email_verified: boolean;
      organization_name: string | null;
      organization_type: string | null;
      interest_count: number;
      title_access_count: number;
      active_title_access_count: number;
      license_package_count: number;
      active_entitlement_count: number;
      payment_count: number;
      paid_payment_count: number;
      total_payment_amount_paise: number;
      interests: Array<{ interestLevel: string; notes: string; createdAt: string | Date }>;
      title_access: Array<{ titleId: string; titleName: string; grantedAt: string | Date; expiresAt: string | Date | null; revokedAt: string | Date | null }>;
      packages: Array<{ id: string; titleName: string; name: string; pricePaise: number; status: string; deliveryStatus: string; paymentId: string | null }>;
      payments: Array<{ id: string; purpose: string; status: string; amountPaise: number; currency: string; provider: string; createdAt: string | Date; verifiedAt: string | Date | null }>;
    }>`
      select
        p.user_id,p.email,p.display_name,p.email_verified,
        coalesce(o.legal_name,p.organization_name) as organization_name,
        o.organization_type,
        (select count(*)::int from bridge_buyer_interest i where i.buyer_user_id=p.user_id) as interest_count,
        (select count(*)::int from bridge_buyer_title_access a where a.buyer_user_id=p.user_id) as title_access_count,
        (select count(*)::int from bridge_buyer_title_access a where a.buyer_user_id=p.user_id and a.revoked_at is null and (a.expires_at is null or a.expires_at>now())) as active_title_access_count,
        (select count(*)::int from bridge_license_packages lp where lp.buyer_user_id=p.user_id) as license_package_count,
        (select count(*)::int from bridge_package_entitlements e where e.buyer_user_id=p.user_id and e.revoked_at is null and (e.expires_at is null or e.expires_at>now())) as active_entitlement_count,
        (select count(*)::int from bridge_payments pay where pay.user_id=p.user_id) as payment_count,
        (select count(*)::int from bridge_payments pay where pay.user_id=p.user_id and pay.status='PAID') as paid_payment_count,
        (select coalesce(sum(pay.amount_paise),0)::bigint from bridge_payments pay where pay.user_id=p.user_id and pay.status='PAID') as total_payment_amount_paise,
        coalesce((
          select jsonb_agg(jsonb_build_object('interestLevel',i.interest_level,'notes',i.notes,'createdAt',i.created_at) order by i.created_at desc)
          from bridge_buyer_interest i where i.buyer_user_id=p.user_id
        ),'[]'::jsonb) as interests,
        coalesce((
          select jsonb_agg(jsonb_build_object('titleId',a.title_id,'titleName',t.name,'grantedAt',a.granted_at,'expiresAt',a.expires_at,'revokedAt',a.revoked_at) order by a.granted_at desc)
          from bridge_buyer_title_access a join bridge_titles t on t.id=a.title_id
          where a.buyer_user_id=p.user_id
        ),'[]'::jsonb) as title_access,
        coalesce((
          select jsonb_agg(jsonb_build_object('id',lp.id,'titleName',t.name,'name',lp.name,'pricePaise',lp.price_paise,'status',lp.status,'deliveryStatus',lp.delivery_status,'paymentId',lp.payment_id) order by lp.created_at desc)
          from bridge_license_packages lp join bridge_titles t on t.id=lp.title_id
          where lp.buyer_user_id=p.user_id
        ),'[]'::jsonb) as packages,
        coalesce((
          select jsonb_agg(jsonb_build_object('id',pay.id,'purpose',pay.purpose,'status',pay.status,'amountPaise',pay.amount_paise,'currency',pay.currency,'provider',pay.provider,'createdAt',pay.created_at,'verifiedAt',pay.verified_at) order by pay.created_at desc)
          from bridge_payments pay where pay.user_id=p.user_id
        ),'[]'::jsonb) as payments
      from bridge_profiles p
      left join bridge_organizations o on o.id=p.organization_id
      where p.account_type='buyer'
        and (${term}::text is null or lower(p.email) like ${term} or lower(p.display_name) like ${term} or lower(coalesce(o.legal_name,p.organization_name,'')) like ${term})
      order by p.display_name,p.email
      limit 100
    `;
    return {
      buyers: rows.map((row) => ({
        userId: row.user_id,
        email: row.email,
        displayName: row.display_name,
        emailVerified: row.email_verified,
        organizationName: row.organization_name,
        organizationType: row.organization_type,
        interestCount: Number(row.interest_count),
        titleAccessCount: Number(row.title_access_count),
        activeTitleAccessCount: Number(row.active_title_access_count),
        licensePackageCount: Number(row.license_package_count),
        activeEntitlementCount: Number(row.active_entitlement_count),
        paymentCount: Number(row.payment_count),
        paidPaymentCount: Number(row.paid_payment_count),
        totalPaymentAmountPaise: Number(row.total_payment_amount_paise),
        interests: row.interests ?? [],
        titleAccess: row.title_access ?? [],
        packages: row.packages ?? [],
        payments: row.payments ?? [],
      })),
      authority: "CRAYONS_BRIDGE",
      readOnly: true,
    };
  });
