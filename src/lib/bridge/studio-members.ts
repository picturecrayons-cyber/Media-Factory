import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { writeAudit } from "./audit";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { bridgeEnv } from "./env";
import { bridgeStudioInvitationUrl } from "./origin";

export type StudioMember = {
  userId: string;
  displayName: string;
  email: string;
  accountType: string;
  membershipRole: string;
  status: string;
  createdAt: string;
};

function tokenPair() {
  const token = randomBytes(32).toString("hex");
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}

async function sendStudioInvite(to: string, url: string, organizationName: string) {
  const { sendBridgeMail } = await import("./mail.server");
  return sendBridgeMail({
    to,
    subject: `Invitation to join ${organizationName} on Crayons Bridge`,
    text: `You have been invited to join ${organizationName} on Crayons Bridge as a Studio Member (not an owner). Sign in to the existing account that received this invitation, then accept it here:\n\n${url}\n\nThis invitation expires in 7 days. If you did not expect it, you can decline it after signing in.`,
  });
}

function requireSuperAdmin(actor: Awaited<ReturnType<typeof requireVerifiedActor>>) {
  if (actor.internalRole !== "super_admin") throw new Error("Global Super Admin access required");
}

async function assertInviteeIdentity(
  tx: Awaited<ReturnType<typeof getSql>>,
  inviteeUserId: string,
  authUserId: string,
  inviteeEmail: string,
) {
  // The authenticated Supabase identity must already be directly bound to the
  // exact invited Bridge profile. Email equality alone is never sufficient.
  if (inviteeUserId !== authUserId) {
    const links = await tx<{ bridge_user_id: string }>`
      select bridge_user_id
      from bridge_loop_identity_links
      where auth_user_id = ${authUserId}::uuid
      limit 1
    `;
    if (links[0]?.bridge_user_id !== inviteeUserId) {
      throw new Error("This authenticated account is not the invited Bridge identity");
    }
  }
  const authRows = await tx<{ email: string }>`
    select email
    from auth.users
    where id = ${authUserId}::uuid and email_confirmed_at is not null
    limit 1
  `;
  if (!authRows[0]?.email || authRows[0].email.toLowerCase() !== inviteeEmail.toLowerCase()) {
    throw new Error("The verified sign-in identity does not match this invitation");
  }
}

export const listStudioMemberInviteOptions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const [organizations, profiles, invitations] = await Promise.all([
      sql<{ id: string; legal_name: string }>`
        select id::text as id, legal_name
        from bridge_organizations
        where status = 'active' and organization_type = 'studio'
        order by legal_name
      `,
      sql<{ user_id: string; email: string; display_name: string; account_type: string }>`
        select p.user_id, p.email, p.display_name, p.account_type
        from bridge_profiles p
        where p.email_verified = true
          and p.internal_role is null
          and p.account_type in ('independent_creator', 'studio')
          and p.organization_id is null
          and exists (
            select 1
            from auth.users au
            left join bridge_loop_identity_links l on l.auth_user_id = au.id
            where au.email_confirmed_at is not null
              and lower(trim(au.email)) = lower(trim(p.email))
              and (au.id::text = p.user_id or l.bridge_user_id = p.user_id)
          )
          and not exists (
            select 1 from bridge_organization_memberships m
            where m.user_id = p.user_id and m.status in ('active', 'suspended')
          )
          and not exists (
            select 1 from bridge_studio_member_invites i
            where i.invitee_user_id = p.user_id and i.status = 'pending' and i.expires_at > now()
          )
        order by p.display_name, p.email
        limit 500
      `,
      sql<{ id: string; invitee_email: string; organization_name: string; status: string; expires_at: string; created_at: string }>`
        select i.id, i.invitee_email, o.legal_name as organization_name,
          i.status, i.expires_at::text, i.created_at::text
        from bridge_studio_member_invites i
        join bridge_organizations o on o.id = i.organization_id
        where i.status = 'pending' and i.expires_at > now()
        order by i.created_at desc
        limit 100
      `,
    ]);
    return {
      organizations,
      eligibleProfiles: profiles,
      invitations,
    };
  });

export const createStudioMemberInvitation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    organizationId: z.string().uuid(),
    inviteeUserId: z.string().min(1).max(256),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const { token, hash } = tokenPair();
    const id = randomBytes(16).toString("hex");

    const invitation = await sql.transaction(async (tx) => {
      const orgs = await tx<{ id: string; legal_name: string; status: string; organization_type: string }>`
        select id::text as id, legal_name, status, organization_type
        from bridge_organizations
        where id = ${data.organizationId}::uuid
        for update
      `;
      const org = orgs[0];
      if (!org || org.status !== "active" || org.organization_type !== "studio") {
        throw new Error("Select an active Studio organization");
      }
      if (data.inviteeUserId === actor.userId) {
        throw new Error("Global Super Admin cannot join a Studio through this invitation workflow");
      }
      const profiles = await tx<{
        user_id: string; email: string; display_name: string; account_type: string;
        internal_role: string | null; email_verified: boolean; organization_id: string | null;
      }>`
        select user_id, email, display_name, account_type, internal_role, email_verified, organization_id::text
        from bridge_profiles
        where user_id = ${data.inviteeUserId}
        for update
      `;
      const profile = profiles[0];
      if (!profile || !profile.email_verified || profile.internal_role !== null ||
          !["independent_creator", "studio"].includes(profile.account_type) || profile.organization_id) {
        throw new Error("The selected account is not eligible for Studio membership");
      }
      const authIdentity = await tx<{ id: string }>`
        select au.id::text as id
        from auth.users au
        left join bridge_loop_identity_links l on l.auth_user_id = au.id
        where au.email_confirmed_at is not null
          and lower(trim(au.email)) = lower(trim(${profile.email}))
          and (au.id::text = ${profile.user_id} or l.bridge_user_id = ${profile.user_id})
        limit 1
      `;
      if (!authIdentity.length) {
        throw new Error("The existing account has no verified, explicitly linked sign-in identity");
      }
      const memberships = await tx<{ organization_id: string }>`
        select organization_id::text
        from bridge_organization_memberships
        where user_id = ${profile.user_id} and status in ('active', 'suspended')
        limit 1
      `;
      if (memberships.length) throw new Error("This account already has an active or suspended Studio membership");
      const pending = await tx<{ id: string }>`
        select id from bridge_studio_member_invites
        where invitee_user_id = ${profile.user_id}
          and status = 'pending' and expires_at > now()
        limit 1
      `;
      if (pending.length) throw new Error("A pending invitation already exists for this account");
      // Expired pending records are terminalized before creating a replacement.
      const expired = await tx<{ id: string }>`
        update bridge_studio_member_invites
        set status = 'revoked', revoked_at = now(), updated_at = now()
        where organization_id = ${org.id}::uuid
          and invitee_user_id = ${profile.user_id}
          and status = 'pending' and expires_at <= now()
        returning id
      `;
      for (const old of expired) {
        await writeAudit({
          actorUserId: actor.userId,
          action: "studio.member_invitation.expired",
          entityType: "studio_member_invitation",
          entityId: old.id,
          metadata: { organizationId: org.id, inviteeUserId: profile.user_id },
        }, tx);
      }
      await tx`
        insert into bridge_studio_member_invites
          (id, organization_id, invitee_user_id, invitee_email, invited_by, token_hash, expires_at)
        values (
          ${id}, ${org.id}::uuid, ${profile.user_id}, ${profile.email},
          ${actor.userId}, ${hash}, now() + interval '7 days'
        )
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.member_invitation.created",
        entityType: "studio_member_invitation",
        entityId: id,
        metadata: { organizationId: org.id, inviteeUserId: profile.user_id, role: "member" },
      }, tx);
      return { email: profile.email, organizationName: org.legal_name };
    });

    try {
      await sendStudioInvite(invitation.email, bridgeStudioInvitationUrl(token, bridgeEnv.appUrl()), invitation.organizationName);
    } catch (error) {
      await sql.transaction(async (tx) => {
        await tx`
          update bridge_studio_member_invites
          set status = 'revoked', revoked_at = now(), updated_at = now()
          where id = ${id} and status = 'pending'
        `;
        await writeAudit({
          actorUserId: actor.userId,
          action: "studio.member_invitation.delivery_failed",
          entityType: "studio_member_invitation",
          entityId: id,
          metadata: { reason: "mail_delivery_failed" },
        }, tx);
      });
      throw new Error("Invitation email could not be delivered; the invitation was safely revoked");
    }
    return { sent: true, invitationId: id, role: "member" as const };
  });

export const revokeStudioMemberInvitation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ invitationId: z.string().min(1).max(128) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; organization_id: string; invitee_user_id: string; status: string }>`
        select id, organization_id::text, invitee_user_id, status
        from bridge_studio_member_invites
        where id = ${data.invitationId}
        for update
      `;
      const invite = rows[0];
      if (!invite || invite.status !== "pending") throw new Error("Only a pending invitation can be revoked");
      await tx`
        update bridge_studio_member_invites
        set status = 'revoked', revoked_at = now(), updated_at = now()
        where id = ${invite.id} and status = 'pending'
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.member_invitation.revoked",
        entityType: "studio_member_invitation",
        entityId: invite.id,
        metadata: { organizationId: invite.organization_id, inviteeUserId: invite.invitee_user_id },
      }, tx);
    });
    return { revoked: true };
  });

export const acceptStudioMemberInvitation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ token: z.string().min(32).max(128) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    if (!context.emailConfirmedAt) throw new Error("Sign in and verify the invited account email before accepting");
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Internal staff identities cannot accept Studio membership invitations");
    const hash = createHash("sha256").update(data.token).digest("hex");
    const sql = await getSql();
    const outcome = await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; organization_id: string; invitee_user_id: string; invitee_email: string;
        invited_by: string; status: string; expires_at: string;
      }>`
        select id, organization_id::text, invitee_user_id, invitee_email, invited_by, status, expires_at::text
        from bridge_studio_member_invites
        where token_hash = ${hash}
        for update
      `;
      const invite = rows[0];
      if (!invite || invite.status !== "pending") throw new Error("Invitation is invalid, already used, or revoked");
      if (new Date(invite.expires_at).getTime() <= Date.now()) {
        await tx`
          update bridge_studio_member_invites
          set status = 'revoked', revoked_at = now(), updated_at = now()
          where id = ${invite.id} and status = 'pending'
        `;
        await writeAudit({
          actorUserId: actor.userId,
          action: "studio.member_invitation.expired",
          entityType: "studio_member_invitation",
          entityId: invite.id,
          metadata: { organizationId: invite.organization_id },
        }, tx);
        return "expired" as const;
      }
      if (invite.invitee_user_id !== actor.userId) {
        throw new Error("This invitation belongs to a different Bridge account");
      }
      await assertInviteeIdentity(tx, invite.invitee_user_id, context.userId, invite.invitee_email);
      const orgs = await tx<{ legal_name: string; status: string; organization_type: string }>`
        select legal_name, status, organization_type
        from bridge_organizations
        where id = ${invite.organization_id}::uuid
        for update
      `;
      const org = orgs[0];
      if (!org || org.status !== "active" || org.organization_type !== "studio") {
        throw new Error("The invited Studio organization is no longer active");
      }
      const profiles = await tx<{
        email: string; account_type: string; internal_role: string | null;
        email_verified: boolean; organization_id: string | null;
      }>`
        select email, account_type, internal_role, email_verified, organization_id::text
        from bridge_profiles
        where user_id = ${invite.invitee_user_id}
        for update
      `;
      const profile = profiles[0];
      if (!profile || !profile.email_verified || profile.email.toLowerCase() !== invite.invitee_email.toLowerCase() ||
          profile.internal_role !== null || !["independent_creator", "studio"].includes(profile.account_type) ||
          profile.organization_id) {
        throw new Error("The invited account no longer meets Studio membership requirements");
      }
      const activeMemberships = await tx<{ organization_id: string }>`
        select organization_id::text
        from bridge_organization_memberships
        where user_id = ${invite.invitee_user_id} and status in ('active', 'suspended')
        limit 1
      `;
      if (activeMemberships.length) throw new Error("The account already belongs to an active or suspended Studio");
      const prior = await tx<{ status: string }>`
        select status from bridge_organization_memberships
        where organization_id = ${invite.organization_id}::uuid and user_id = ${invite.invitee_user_id}
        limit 1
      `;
      if (prior.length) throw new Error("A previous membership record exists; administrator review is required");
      await tx`
        update bridge_profiles
        set account_type = 'studio',
            organization_id = ${invite.organization_id}::uuid,
            organization_name = ${org.legal_name},
            updated_at = now()
        where user_id = ${invite.invitee_user_id}
      `;
      await tx`
        insert into bridge_organization_memberships
          (organization_id, user_id, membership_role, status, created_by)
        values (${invite.organization_id}::uuid, ${invite.invitee_user_id}, 'member', 'active', ${invite.invited_by})
      `;
      await tx`
        update bridge_studio_member_invites
        set status = 'accepted', accepted_at = now(), updated_at = now()
        where id = ${invite.id} and status = 'pending'
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.member_invitation.accepted",
        entityType: "studio_member_invitation",
        entityId: invite.id,
        metadata: { organizationId: invite.organization_id, membershipRole: "member" },
      }, tx);
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.membership.created",
        entityType: "bridge_organization_membership",
        entityId: `${invite.organization_id}:${invite.invitee_user_id}`,
        metadata: { organizationId: invite.organization_id, userId: invite.invitee_user_id, membershipRole: "member" },
      }, tx);
    });
    if (outcome === "expired") throw new Error("Invitation has expired");
    return { accepted: true, membershipRole: "member" as const };
  });

export const rejectStudioMemberInvitation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ token: z.string().min(32).max(128) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    if (!context.emailConfirmedAt) throw new Error("Sign in and verify the invited account email before declining");
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Internal staff identities cannot decline Studio membership invitations");
    const hash = createHash("sha256").update(data.token).digest("hex");
    const sql = await getSql();
    const outcome = await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; invitee_user_id: string; invitee_email: string; status: string; expires_at: string }>`
        select id, invitee_user_id, invitee_email, status, expires_at::text
        from bridge_studio_member_invites where token_hash = ${hash} for update
      `;
      const invite = rows[0];
      if (!invite || invite.status !== "pending") throw new Error("Invitation is invalid, already used, or revoked");
      if (invite.invitee_user_id !== actor.userId) throw new Error("This invitation belongs to a different Bridge account");
      await assertInviteeIdentity(tx, invite.invitee_user_id, context.userId, invite.invitee_email);
      if (new Date(invite.expires_at).getTime() <= Date.now()) {
        await tx`
          update bridge_studio_member_invites
          set status = 'revoked', revoked_at = now(), updated_at = now()
          where id = ${invite.id} and status = 'pending'
        `;
        await writeAudit({
          actorUserId: actor.userId,
          action: "studio.member_invitation.expired",
          entityType: "studio_member_invitation",
          entityId: invite.id,
        }, tx);
        return "expired" as const;
      }
      await tx`
        update bridge_studio_member_invites
        set status = 'rejected', rejected_at = now(), updated_at = now()
        where id = ${invite.id} and status = 'pending'
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "studio.member_invitation.rejected",
        entityType: "studio_member_invitation",
        entityId: invite.id,
      }, tx);
    });
    if (outcome === "expired") throw new Error("Invitation has expired");
    return { rejected: true };
  });

export const listMyStudioMemberInvitations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) return { invitations: [] };
    const sql = await getSql();
    const rows = await sql<{
      id: string; organization_name: string; invitee_email: string; expires_at: string;
    }>`
      select i.id, o.legal_name as organization_name, i.invitee_email, i.expires_at::text
      from bridge_studio_member_invites i
      join bridge_organizations o on o.id = i.organization_id
      where i.invitee_user_id = ${actor.userId}
        and i.status = 'pending' and i.expires_at > now()
      order by i.created_at desc
    `;
    return { invitations: rows };
  });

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
      user_id: string; display_name: string; email: string; account_type: string;
      membership_role: string; status: string; created_at: string | Date;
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
        userId: row.user_id, displayName: row.display_name, email: row.email,
        accountType: row.account_type, membershipRole: row.membership_role,
        status: row.status,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      })),
    };
  });
