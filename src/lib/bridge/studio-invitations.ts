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
import { assertCanInviteStudioRole, assertEligibleStudioInvitee, normalizeStudioInviteEmail } from "./studio-invitations-policy";

const inviteRole = z.enum(["admin", "member", "producer", "dit"]);
const emailSchema = z.string().trim().email().max(320);
const reasonSchema = z.string().trim().min(8).max(1000);

function tokenPair() {
  const token = randomBytes(32).toString("hex");
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}

async function sendStudioInvite(to: string, url: string, organizationName: string, role: string) {
  const { sendBridgeMail } = await import("./mail.server");
  return sendBridgeMail({
    to,
    subject: `Invitation to join ${organizationName} on Crayons Bridge`,
    text: `You have been invited to join ${organizationName} on Crayons Bridge as ${role}. Sign in to the existing verified account that received this invitation, then accept it here:\n\n${url}\n\nThis invitation expires in 7 days. Each person uses their own Bridge login. If you did not expect it, decline it after signing in.`,
  });
}

async function requireStudioManager(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId) {
    throw new Error("Verified Studio organization membership required");
  }
  return actor;
}

async function lockAndAuthorizeManager(tx: Awaited<ReturnType<typeof getSql>>, actor: Awaited<ReturnType<typeof requireStudioManager>>) {
  const organizations = await tx<{ id: string; legal_name: string }>`select id::text as id, legal_name
    from bridge_organizations where id = ${actor.organizationId}::uuid and status = 'active'
 for update`;
  const organization = organizations[0];
  if (!organization) throw new Error("Active Studio organization required");
  const memberships = await tx<{ membership_role: string }>`select membership_role
    from bridge_organization_memberships
    where organization_id = ${actor.organizationId}::uuid
      and user_id = ${actor.userId} and status = 'active' for update`;
  const role = memberships[0]?.membership_role;
  if (role !== "owner" && role !== "admin") throw new Error("Active Studio owner/admin membership required");
  if (role === "admin") {
    const grants = await tx<{ permission_key: string }>`select permission_key from bridge_studio_admin_permissions
      where organization_id = ${actor.organizationId}::uuid and user_id = ${actor.userId}
        and permission_key = ${"studio.invitations.manage_operational"} and revoked_at is null limit 1`;
    if (!grants[0]) throw new Error("Studio Admin has not been granted invitation-management permission by the Studio Owner");
  }
  return { organization, role };
}

async function assertInviteeIdentity(tx: Awaited<ReturnType<typeof getSql>>, inviteeUserId: string, authUserId: string, inviteeEmail: string) {
  if (inviteeUserId !== authUserId) {
    const links = await tx<{ bridge_user_id: string }>`select bridge_user_id
      from bridge_loop_identity_links where auth_user_id = ${authUserId}::uuid limit 1`;
    if (links[0]?.bridge_user_id !== inviteeUserId) {
      throw new Error("This authenticated account is not the invited Bridge identity");
    }
  }
  const authRows = await tx<{ email: string }>`select email from auth.users
    where id = ${authUserId}::uuid and email_confirmed_at is not null limit 1`;
  if (!authRows[0]?.email || authRows[0].email.trim().toLowerCase() !== inviteeEmail.trim().toLowerCase()) {
    throw new Error("The verified sign-in identity does not match this invitation");
  }
}

export const listStudioMemberInvitations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireStudioManager(context.userId);
    const sql = await getSql();
    await sql.transaction(async (tx) => { await lockAndAuthorizeManager(tx, actor); });
    const rows = await sql<{
      id: string; invitee_email: string; invited_role: string; expires_at: string; created_at: string;
    }>`select id, invitee_email, invited_role, expires_at::text, created_at::text
      from bridge_studio_member_invites
      where organization_id = ${actor.organizationId}::uuid
        and status = 'pending' and expires_at > now()
      order by created_at desc limit 100`;
    return { invitations: rows };
  });

export const createStudioMemberInvitation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ email: emailSchema, role: inviteRole }))
  .handler(async ({ context, data }) => {
    const actor = await requireStudioManager(context.userId);
    const sql = await getSql();
    const { token, hash } = tokenPair();
    const invitationId = randomBytes(16).toString("hex");

    const invitation = await sql.transaction(async (tx) => {
      const { organization, role: managerRole } = await lockAndAuthorizeManager(tx, actor);
      assertCanInviteStudioRole(managerRole, data.role);
      const profiles = await tx<{
        user_id: string; email: string; account_type: string; internal_role: string | null;
        email_verified: boolean; organization_id: string | null;
      }>`select user_id, email, account_type, internal_role, email_verified, organization_id::text
        from bridge_profiles where lower(trim(email)) = ${normalizeStudioInviteEmail(data.email)}
        for update`;
      if (profiles.length !== 1) throw new Error("An exact existing Bridge account with this email is required");
      const profile = profiles[0];
      assertEligibleStudioInvitee(profile, actor.userId);
      const authIdentity = await tx<{ id: string }>`select au.id::text as id
        from auth.users au left join bridge_loop_identity_links l on l.auth_user_id = au.id
        where au.email_confirmed_at is not null
          and lower(trim(au.email)) = lower(trim(${profile.email}))
          and (au.id::text = ${profile.user_id} or l.bridge_user_id = ${profile.user_id})
        limit 1`;
      if (!authIdentity.length) throw new Error("The account has no verified, explicitly linked sign-in identity");
      const memberships = await tx<{ organization_id: string }>`select organization_id::text
        from bridge_organization_memberships where user_id = ${profile.user_id}
          and status in ('active', 'suspended') limit 1`;
      if (memberships.length) throw new Error("This account already belongs to an active or suspended Studio");
      const pending = await tx<{ id: string }>`select id from bridge_studio_member_invites
        where invitee_user_id = ${profile.user_id} and status = 'pending' and expires_at > now() limit 1`;
      if (pending.length) throw new Error("This account already has a pending Studio invitation");
      const expired = await tx<{ id: string }>`update bridge_studio_member_invites
        set status = 'revoked', revoked_at = now(), updated_at = now()
        where invitee_user_id = ${profile.user_id} and status = 'pending' and expires_at <= now()
        returning id`;
      for (const row of expired) {
        await writeAudit({ actorUserId: actor.userId, action: "studio.member_invitation.expired",
          entityType: "studio_member_invitation", entityId: row.id,
          metadata: { organizationId: organization.id, inviteeUserId: profile.user_id } }, tx);
      }
      await tx`insert into bridge_studio_member_invites
        (id, organization_id, invitee_user_id, invitee_email, invited_by, invited_role, token_hash, expires_at)
        values (${invitationId}, ${organization.id}::uuid, ${profile.user_id}, ${profile.email},
          ${actor.userId}, ${data.role}, ${hash}, now() + interval '7 days')`;
      await writeAudit({ actorUserId: actor.userId, action: "studio.member_invitation.created",
        entityType: "studio_member_invitation", entityId: invitationId,
        metadata: { organizationId: organization.id, inviteeUserId: profile.user_id, role: data.role } }, tx);
      return { email: profile.email, organizationName: organization.legal_name };
    });

    try {
      await sendStudioInvite(invitation.email,
        bridgeStudioInvitationUrl(token, bridgeEnv.appUrl()), invitation.organizationName, data.role);
    } catch {
      await sql.transaction(async (tx) => {
        await tx`update bridge_studio_member_invites set status = 'revoked',
          revoked_at = now(), updated_at = now() where id = ${invitationId} and status = 'pending'`;
        await writeAudit({ actorUserId: actor.userId, action: "studio.member_invitation.delivery_failed",
          entityType: "studio_member_invitation", entityId: invitationId,
          metadata: { organizationId: actor.organizationId, reason: "mail_delivery_failed" } }, tx);
      });
      throw new Error("Invitation email could not be delivered; the invitation was safely revoked");
    }
    return { sent: true, invitationId, role: data.role };
  });

export const revokeStudioMemberInvitation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ invitationId: z.string().min(16).max(128) }))
  .handler(async ({ context, data }) => {
    const actor = await requireStudioManager(context.userId);
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      await lockAndAuthorizeManager(tx, actor);
      const rows = await tx<{ id: string; invitee_user_id: string; invited_role: string; status: string }>`select id,
        invitee_user_id, invited_role, status from bridge_studio_member_invites
        where id = ${data.invitationId} and organization_id = ${actor.organizationId}::uuid for update`;
      const invite = rows[0];
      if (!invite || invite.status !== "pending") throw new Error("Only a pending invitation in your Studio can be revoked");
      await tx`update bridge_studio_member_invites set status = 'revoked',
        revoked_at = now(), updated_at = now() where id = ${invite.id} and status = 'pending'`;
      await writeAudit({ actorUserId: actor.userId, action: "studio.member_invitation.revoked",
        entityType: "studio_member_invitation", entityId: invite.id,
        metadata: { organizationId: actor.organizationId, inviteeUserId: invite.invitee_user_id, role: invite.invited_role } }, tx);
    });
    return { revoked: true };
  });

export const acceptStudioMemberInvitation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/i) }))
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
        invited_by: string; invited_role: "admin" | "member" | "producer" | "dit"; status: string; expires_at: string;
      }>`select id, organization_id::text, invitee_user_id, invitee_email, invited_by,
        invited_role, status, expires_at::text from bridge_studio_member_invites
        where token_hash = ${hash} for update`;
      const invite = rows[0];
      if (!invite || invite.status !== "pending") throw new Error("Invitation is invalid, already used, or revoked");
      if (new Date(invite.expires_at).getTime() <= Date.now()) {
        await tx`update bridge_studio_member_invites set status = 'revoked',
          revoked_at = now(), updated_at = now() where id = ${invite.id} and status = 'pending'`;
        await writeAudit({ actorUserId: actor.userId, action: "studio.member_invitation.expired",
          entityType: "studio_member_invitation", entityId: invite.id,
          metadata: { organizationId: invite.organization_id } }, tx);
        return "expired" as const;
      }
      if (invite.invitee_user_id !== actor.userId) throw new Error("This invitation belongs to a different Bridge account");
      await assertInviteeIdentity(tx, invite.invitee_user_id, context.userId, invite.invitee_email);
      const orgs = await tx<{ legal_name: string; status: string }>`select legal_name,
        status from bridge_organizations where id = ${invite.organization_id}::uuid for update`;
      const org = orgs[0];
      if (!org || org.status !== "active") {
        throw new Error("The invited Studio organization is no longer active");
      }
      const profiles = await tx<{
        email: string; account_type: string; internal_role: string | null;
        email_verified: boolean; organization_id: string | null;
      }>`select email, account_type, internal_role, email_verified, organization_id::text
        from bridge_profiles where user_id = ${invite.invitee_user_id} for update`;
      const profile = profiles[0];
      if (!profile || !profile.email_verified || profile.email.trim().toLowerCase() !== invite.invitee_email.trim().toLowerCase() ||
          profile.internal_role !== null || profile.account_type !== "studio" ||
          profile.organization_id) {
        throw new Error("The invited account no longer meets Studio membership requirements");
      }
      const activeMemberships = await tx<{ organization_id: string }>`select organization_id::text
        from bridge_organization_memberships where user_id = ${invite.invitee_user_id}
          and status in ('active', 'suspended') limit 1`;
      if (activeMemberships.length) throw new Error("The account already belongs to an active or suspended Studio");
      const prior = await tx<{ status: string }>`select status from bridge_organization_memberships
        where organization_id = ${invite.organization_id}::uuid and user_id = ${invite.invitee_user_id} for update`;
      if (prior.length && prior[0].status !== "removed") {
        throw new Error("A previous active or suspended membership exists; administrator review is required");
      }
      await tx`update bridge_profiles set
        organization_id = ${invite.organization_id}::uuid, organization_name = ${org.legal_name}, updated_at = now()
        where user_id = ${invite.invitee_user_id} and account_type = 'studio'`;
      if (prior.length) {
        await tx`update bridge_organization_memberships
          set membership_role = ${invite.invited_role}, status = 'active',
            created_by = ${invite.invited_by}, updated_at = now()
          where organization_id = ${invite.organization_id}::uuid and user_id = ${invite.invitee_user_id}`;
      } else {
        await tx`insert into bridge_organization_memberships
          (organization_id, user_id, membership_role, status, created_by)
          values (${invite.organization_id}::uuid, ${invite.invitee_user_id}, ${invite.invited_role}, 'active', ${invite.invited_by})`;
      }
      await tx`update bridge_studio_member_invites set status = 'accepted',
        accepted_at = now(), updated_at = now() where id = ${invite.id} and status = 'pending'`;
      await writeAudit({ actorUserId: actor.userId, action: "studio.member_invitation.accepted",
        entityType: "studio_member_invitation", entityId: invite.id,
        metadata: { organizationId: invite.organization_id, membershipRole: invite.invited_role } }, tx);
      await writeAudit({ actorUserId: actor.userId, action: "studio.membership.created",
        entityType: "bridge_organization_membership", entityId: `${invite.organization_id}:${invite.invitee_user_id}`,
        metadata: { organizationId: invite.organization_id, userId: invite.invitee_user_id, membershipRole: invite.invited_role } }, tx);
      return invite.invited_role;
    });
    if (outcome === "expired") throw new Error("Invitation has expired");
    return { accepted: true, membershipRole: outcome };
  });

export const rejectStudioMemberInvitation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/i) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    if (!context.emailConfirmedAt) throw new Error("Sign in and verify the invited account email before declining");
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Internal staff identities cannot decline Studio membership invitations");
    const hash = createHash("sha256").update(data.token).digest("hex");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; organization_id: string; invitee_user_id: string;
        invitee_email: string; status: string; expires_at: string }>`select id, organization_id::text,
        invitee_user_id, invitee_email, status, expires_at::text
        from bridge_studio_member_invites where token_hash = ${hash} for update`;
      const invite = rows[0];
      if (!invite || invite.status !== "pending" || invite.invitee_user_id !== actor.userId) {
        throw new Error("Invitation is invalid or belongs to another account");
      }
      await assertInviteeIdentity(tx, invite.invitee_user_id, context.userId, invite.invitee_email);
      if (new Date(invite.expires_at).getTime() <= Date.now()) {
        await tx`update bridge_studio_member_invites set status = 'revoked',
          revoked_at = now(), updated_at = now() where id = ${invite.id} and status = 'pending'`;
        await writeAudit({ actorUserId: actor.userId, action: "studio.member_invitation.expired",
          entityType: "studio_member_invitation", entityId: invite.id,
          metadata: { organizationId: invite.organization_id } }, tx);
        return;
      }
      await tx`update bridge_studio_member_invites set status = 'rejected',
        rejected_at = now(), updated_at = now() where id = ${invite.id} and status = 'pending'`;
      await writeAudit({ actorUserId: actor.userId, action: "studio.member_invitation.rejected",
        entityType: "studio_member_invitation", entityId: invite.id,
        metadata: { organizationId: invite.organization_id } }, tx);
    });
    return { rejected: true };
  });
