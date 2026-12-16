import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { requireVerifiedActor, loadActor } from "./session";
import { getSql } from "@/lib/db";
import { writeAudit } from "./audit";
import { bridgeEnv } from "./env";
import { bridgeStudioInvitationUrl } from "./origin";
import { assertNotDevUser } from "./guards";

export type StudioInvite = {
  id: string;
  email: string;
  membershipRole: string;
  expiresAt: string;
};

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
  .handler(async ({ context }): Promise<{ members: StudioMember[]; invites: StudioInvite[] }> => {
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
        and p.account_type = 'studio'
        and m.status in ('active', 'suspended')
        and o.status = 'active'
      order by case m.membership_role
        when 'owner' then 0 when 'admin' then 1 when 'producer' then 2
        when 'dit' then 3 else 4 end, p.display_name, p.email
    `;
    const inviteRows = await sql<{
      id: string;
      email: string;
      membership_role: string;
      expires_at: string | Date;
    }>`select id::text as id, email, membership_role, expires_at
      from bridge_studio_invites
      where organization_id = ${actor.organizationId}::uuid
        and accepted_at is null
        and revoked_at is null
        and expires_at > now()
      order by created_at desc
      limit 100`;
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
      invites: inviteRows.map((row) => ({
        id: row.id,
        email: row.email,
        membershipRole: row.membership_role,
        expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : String(row.expires_at),
      })),
    };
  });


function studioInviteToken() {
  const token = randomBytes(32).toString("hex");
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}

async function sendStudioInviteMail(to: string, role: string, organizationName: string, url: string) {
  const { sendBridgeMail } = await import("./mail.server");
  await sendBridgeMail({
    to,
    subject: `Crayons Bridge Studio invitation — ${organizationName}`,
    text: `You have been invited to join ${organizationName} on Crayons Bridge as ${role}.\n\nAccept the invitation:\n${url}\n\nThis invitation expires in 7 days and can be used once.\n`,
  });
}

/** Owner/Admin invite Studio colleagues; internal staff and public SaaS roles cannot use this endpoint. */
export const createStudioMemberInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    email: z.string().email().max(254),
    role: z.enum(["admin", "producer", "finance", "project_member", "read_only", "dit", "member"]),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId) {
      throw new Error("Active Studio organization membership required");
    }
    if (actor.membershipRole !== "owner" && actor.membershipRole !== "admin") {
      throw new Error("Only Studio Owners and Admins can invite members");
    }
    if (actor.membershipRole === "admin" && data.role === "admin") {
      throw new Error("Only a Studio Owner can invite another Admin");
    }

    const email = data.email.trim().toLowerCase();
    if (email === actor.email.toLowerCase()) throw new Error("You cannot invite your own account");
    const sql = await getSql();
    const organization = await sql<{ legal_name: string }>`
      select o.legal_name
      from bridge_organizations o
      join bridge_organization_memberships m on m.organization_id = o.id
      where o.id = ${actor.organizationId}::uuid
        and o.status = 'active'
        and m.user_id = ${actor.userId}
        and m.status = 'active'
        and m.membership_role = ${actor.membershipRole}
      limit 1
    `;
    if (!organization[0]) throw new Error("Active Studio organization not found");

    const recipientRows = await sql<{
      account_type: string;
      organization_id: string | null;
      active_membership_organization_id: string | null;
    }>`
      select p.account_type, p.organization_id::text as organization_id,
        m.organization_id::text as active_membership_organization_id
      from bridge_profiles p
      left join bridge_organization_memberships m
        on m.user_id = p.user_id and m.status = 'active'
      where lower(trim(p.email)) = ${email}
      limit 1
    `;
    const recipient = recipientRows[0];
    if (recipient && recipient.account_type !== "studio") {
      throw new Error("This email already belongs to a non-Studio Bridge account. Ask the recipient to use a separate Studio account.");
    }
    if (
      recipient?.organization_id && recipient.organization_id !== actor.organizationId ||
      recipient?.active_membership_organization_id && recipient.active_membership_organization_id !== actor.organizationId
    ) {
      throw new Error("This email is already linked to another Studio organization.");
    }
    if (recipient?.active_membership_organization_id === actor.organizationId) {
      throw new Error("This person is already an active member of your Studio.");
    }

    const { token, hash } = studioInviteToken();
    const inviteId = randomUUID();
    await sql.transaction(async (tx) => {
      // Serialize invitations for this organization/email pair so concurrent requests
      // cannot race the partial unique index while an expired invitation is retired.
      await tx`select pg_advisory_xact_lock(hashtextextended(${actor.organizationId + ":" + email}, 0))`;
      await tx`
        update bridge_studio_invites
        set revoked_at = now()
        where organization_id = ${actor.organizationId}::uuid
          and lower(trim(email)) = ${email}
          and accepted_at is null
          and revoked_at is null
          and expires_at <= now()
      `;
      await tx`
        insert into bridge_studio_invites
          (id, organization_id, email, membership_role, token_hash, invited_by, expires_at)
        values (
          ${inviteId}::uuid, ${actor.organizationId}::uuid, ${email}, ${data.role},
          ${hash}, ${actor.userId}, ${new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()}
        )
      `;
    });
    const url = bridgeStudioInvitationUrl(token, bridgeEnv.appUrl());
    try {
      await sendStudioInviteMail(email, data.role, organization[0].legal_name, url);
    } catch (error) {
      await sql`update bridge_studio_invites set revoked_at = now() where id = ${inviteId}::uuid and accepted_at is null`;
      throw error;
    }
    await writeAudit({
      actorUserId: actor.userId,
      action: "studio.member_invited",
      entityType: "bridge_studio_invite",
      entityId: inviteId,
      metadata: { organizationId: actor.organizationId, email, role: data.role },
    });
    return { sent: true };
  });

/** Revoke an unaccepted invitation within the active Studio organization. */
export const revokeStudioMemberInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ inviteId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId ||
      (actor.membershipRole !== "owner" && actor.membershipRole !== "admin")) {
      throw new Error("Active Studio Owner/Admin membership required");
    }
    const sql = await getSql();
    const revoked = await sql<{ id: string }>`update bridge_studio_invites
      set revoked_at = now()
      where id = ${data.inviteId}::uuid
        and organization_id = ${actor.organizationId}::uuid
        and accepted_at is null
        and revoked_at is null
      returning id::text as id`;
    if (!revoked[0]) throw new Error("Pending Studio invitation not found or already used");
    await writeAudit({
      actorUserId: actor.userId,
      action: "studio.member_invitation_revoked",
      entityType: "bridge_studio_invite",
      entityId: revoked[0].id,
      metadata: { organizationId: actor.organizationId },
    });
    return { revoked: true };
  });

/** Accept a single-use Studio invitation using the signed-in, email-verified Studio identity. */
export const acceptStudioMemberInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ token: z.string().min(32).max(256) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    if (!context.emailConfirmedAt) throw new Error("Confirm your email before accepting a Studio invitation.");
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "studio") {
      throw new Error("A verified public Studio account is required");
    }
    const hash = createHash("sha256").update(data.token).digest("hex");
    const sql = await getSql();
    const accepted = await sql.transaction(async (tx) => {
      const invites = await tx<{
        id: string; organization_id: string; email: string; membership_role: string;
        invited_by: string; expires_at: string | Date; accepted_at: string | null; revoked_at: string | null;
      }>`
        select id, organization_id::text as organization_id, email, membership_role,
          invited_by, expires_at, accepted_at, revoked_at
        from bridge_studio_invites
        where token_hash = ${hash}
        for update
      `;
      const invite = invites[0];
      if (!invite || invite.accepted_at || invite.revoked_at || new Date(invite.expires_at) <= new Date()) {
        throw new Error("Studio invitation is invalid, expired, or already used");
      }
      if (invite.email.trim().toLowerCase() !== actor.email.trim().toLowerCase()) {
        throw new Error("Invitation email does not match the signed-in Studio account");
      }
      const organizations = await tx<{ legal_name: string }>`
        select legal_name from bridge_organizations
        where id = ${invite.organization_id}::uuid and status = 'active'
        limit 1
      `;
      if (!organizations[0]) throw new Error("Inviting Studio organization is not active");
      const inviterProfiles = await tx<{ internal_role: string | null; email_verified: boolean }>`
        select internal_role, email_verified
        from bridge_profiles
        where user_id = ${invite.invited_by}
        limit 1
        for update
      `;
      const inviterProfile = inviterProfiles[0];
      const inviterMembership = await tx<{ membership_role: string }>`
        select membership_role from bridge_organization_memberships
        where organization_id = ${invite.organization_id}::uuid
          and user_id = ${invite.invited_by}
          and status = 'active'
        limit 1
      `;
      const invitedBySuperAdmin = inviterProfile?.internal_role === "super_admin" && inviterProfile.email_verified;
      const invitedByStudioManager = Boolean(
        inviterMembership[0] &&
        ["owner", "admin"].includes(inviterMembership[0].membership_role) &&
        !(inviterMembership[0].membership_role === "admin" && invite.membership_role === "admin")
      );
      if (!invitedBySuperAdmin && !invitedByStudioManager) {
        throw new Error("Studio invitation is no longer authorized by an active Studio Owner/Admin or verified Super Admin");
      }

      const profiles = await tx<{ account_type: string; organization_id: string | null }>`
        select account_type, organization_id::text as organization_id
        from bridge_profiles
        where user_id = ${actor.userId}
        for update
      `;
      const profile = profiles[0];
      if (!profile || profile.account_type !== "studio") throw new Error("Studio profile required");
      if (profile.organization_id && profile.organization_id !== invite.organization_id) {
        throw new Error("This account already belongs to another Studio organization");
      }
      const activeMemberships = await tx<{ organization_id: string }>`
        select organization_id::text as organization_id
        from bridge_organization_memberships
        where user_id = ${actor.userId} and status = 'active'
        limit 1
      `;
      if (activeMemberships[0] && activeMemberships[0].organization_id !== invite.organization_id) {
        throw new Error("This account already has an active Studio membership elsewhere");
      }
      if (activeMemberships[0]) throw new Error("This Studio account is already an active member of the organization");

      const memberships = await tx<{ user_id: string }>`
        insert into bridge_organization_memberships
          (organization_id, user_id, membership_role, status, created_by)
        values (${invite.organization_id}::uuid, ${actor.userId}, ${invite.membership_role}, 'active', ${invite.invited_by})
        on conflict (organization_id, user_id) do update
          set membership_role = excluded.membership_role,
              status = 'active',
              created_by = excluded.created_by,
              updated_at = now()
          where bridge_organization_memberships.status in ('invited', 'suspended', 'removed')
        returning user_id
      `;
      if (!memberships[0]) throw new Error("Existing Studio membership cannot be reactivated by this invitation");
      await tx`
        update bridge_profiles
        set organization_id = ${invite.organization_id}::uuid,
            organization_name = ${organizations[0].legal_name},
            updated_at = now()
        where user_id = ${actor.userId} and account_type = 'studio'
      `;
      const consumedInvite = await tx<{ id: string }>`
        update bridge_studio_invites set accepted_at = now()
        where id = ${invite.id}::uuid
          and accepted_at is null
          and revoked_at is null
          and expires_at > now()
        returning id::text as id
      `;
      if (!consumedInvite[0]) throw new Error("Studio invitation expired or was already used");
      return { organizationId: invite.organization_id, role: invite.membership_role, inviteId: invite.id };
    });
    await writeAudit({
      actorUserId: actor.userId,
      action: "studio.member_invitation_accepted",
      entityType: "bridge_studio_invite",
      entityId: accepted.inviteId,
      metadata: { organizationId: accepted.organizationId, role: accepted.role },
    });
    const updatedActor = await loadActor(context.userId);
    return { accepted: true, profile: updatedActor };
  });


const studioAdminInviteInput = z.object({
  organizationId: z.string().uuid(),
  email: z.string().email().max(254),
  role: z.enum(["admin", "producer", "finance", "project_member", "read_only", "dit", "member"]),
});

/** Internal Super Admin-only organization picker for the private Studio onboarding desk. */
export const listStudioOrganizationsForAdmin = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    const sql = await getSql();
    return sql<{ id: string; legal_name: string; status: string }>`
      select id::text as id, legal_name, status
      from bridge_organizations
      where status = 'active'
      order by legal_name
      limit 200
    `;
  });

/** Super Admin can invite a Studio member into a selected active organization; acceptance remains mandatory. */
export const createStudioOrganizationInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(studioAdminInviteInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");

    const email = data.email.trim().toLowerCase();
    const sql = await getSql();
    const organizations = await sql<{ id: string; legal_name: string }>`
      select id::text as id, legal_name
      from bridge_organizations
      where id = ${data.organizationId}::uuid and status = 'active'
      limit 1
    `;
    const organization = organizations[0];
    if (!organization) throw new Error("Active Studio organization not found");

    const recipients = await sql<{
      account_type: string;
      organization_id: string | null;
      active_membership_organization_id: string | null;
    }>`
      select p.account_type, p.organization_id::text as organization_id,
        m.organization_id::text as active_membership_organization_id
      from bridge_profiles p
      left join bridge_organization_memberships m
        on m.user_id = p.user_id and m.status = 'active'
      where lower(trim(p.email)) = ${email}
      limit 1
    `;
    const recipient = recipients[0];
    if (recipient && recipient.account_type !== "studio") {
      throw new Error("This email already belongs to a non-Studio Bridge account.");
    }
    if (
      (recipient?.organization_id && recipient.organization_id !== organization.id) ||
      (recipient?.active_membership_organization_id && recipient.active_membership_organization_id !== organization.id)
    ) {
      throw new Error("This email is already linked to another Studio organization.");
    }
    if (recipient?.active_membership_organization_id === organization.id) {
      throw new Error("This person is already an active member of the selected Studio.");
    }

    const { token, hash } = studioInviteToken();
    const inviteId = randomUUID();
    await sql.transaction(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${organization.id + ":" + email}, 0))`;
      await tx`
        update bridge_studio_invites
        set revoked_at = now()
        where organization_id = ${organization.id}::uuid
          and lower(trim(email)) = ${email}
          and accepted_at is null
          and revoked_at is null
          and expires_at <= now()
      `;
      await tx`
        insert into bridge_studio_invites
          (id, organization_id, email, membership_role, token_hash, invited_by, expires_at)
        values (
          ${inviteId}::uuid, ${organization.id}::uuid, ${email}, ${data.role},
          ${hash}, ${actor.userId}, ${new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()}
        )
      `;
    });
    const url = bridgeStudioInvitationUrl(token, bridgeEnv.appUrl());
    try {
      await sendStudioInviteMail(email, data.role, organization.legal_name, url);
    } catch (error) {
      await sql`update bridge_studio_invites set revoked_at = now() where id = ${inviteId}::uuid and accepted_at is null`;
      throw error;
    }
    await writeAudit({
      actorUserId: actor.userId,
      action: "studio.member_invited_by_super_admin",
      entityType: "bridge_studio_invite",
      entityId: inviteId,
      metadata: { organizationId: organization.id, email, role: data.role },
    });
    return { sent: true };
  });
