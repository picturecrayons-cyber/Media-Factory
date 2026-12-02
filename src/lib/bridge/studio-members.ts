import { createServerFn } from "@tanstack/react-start";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { bridgeEnv } from "./env";

const ROLES = ["admin", "producer", "dit", "member"] as const;
type ManagerRole = "owner" | "admin";

async function manager(userId: string, allowed: readonly ManagerRole[] = ["owner", "admin"]) {
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId) throw new Error("Active Studio membership required");
  const sql = await getSql();
  const rows = await sql<{ membership_role: string }>`
    select m.membership_role from bridge_organization_memberships m
    join bridge_organizations o on o.id=m.organization_id and o.status='active'
    where m.organization_id=${actor.organizationId}::uuid and m.user_id=${actor.userId} and m.status='active' limit 1
  `;
  const role = rows[0]?.membership_role;
  if (!role || !allowed.includes(role as ManagerRole)) throw new Error("Studio owner/admin permission required");
  return { actor, sql, role: role as ManagerRole };
}

export type StudioMember = {
  userId: string; displayName: string; email: string; accountType: string;
  membershipRole: string; status: string; createdAt: string;
};

export const listStudioMembers = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ members: StudioMember[]; actorRole: "owner" | "admin" }> => {
    assertNotDevUser(context.userId);
    const { actor, sql } = await manager(context.userId);
    const rows = await sql<{
      user_id: string; display_name: string; email: string; account_type: string;
      membership_role: string; status: string; created_at: string | Date;
    }>`
      select p.user_id,p.display_name,p.email,p.account_type,m.membership_role,m.status,m.created_at
      from bridge_organization_memberships m join bridge_profiles p on p.user_id=m.user_id
      join bridge_organizations o on o.id=m.organization_id
      where m.organization_id=${actor.organizationId}::uuid and m.status in ('active','suspended') and o.status='active'
      order by case m.membership_role when 'owner' then 0 when 'admin' then 1 when 'producer' then 2 when 'dit' then 3 else 4 end,p.display_name,p.email
    `;
    return { actorRole: (await manager(context.userId)).role, members: rows.map(r => ({
      userId:r.user_id,displayName:r.display_name,email:r.email,accountType:r.account_type,
      membershipRole:r.membership_role,status:r.status,
      createdAt:r.created_at instanceof Date?r.created_at.toISOString():String(r.created_at),
    })) };
  });

/** Creates a single-use, email-bound invitation and delivers the token only by transactional email. */
export const inviteStudioMember = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator(z.object({ email:z.string().email().max(320), role:z.enum(ROLES) }))
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const { actor,sql,role } = await manager(context.userId);
    if (data.role==="admin" && role!=="owner") throw new Error("Only the owner can invite an admin");
    const email=data.email.trim().toLowerCase();
    const token=randomBytes(32).toString("hex");
    const hash=createHash("sha256").update(token).digest("hex");
    const expires=new Date(Date.now()+7*86400000);
    const alreadyMember=await sql<{user_id:string}>`
      select m.user_id from bridge_organization_memberships m
      join bridge_profiles p on p.user_id=m.user_id
      where m.organization_id=${actor.organizationId}::uuid and lower(p.email)=${email}
        and m.status in ('active','suspended') limit 1
    `;
    if(alreadyMember.length) throw new Error("This email already has a membership in the Studio organization");
    const existing=await sql<{id:string}>`
      select id::text as id from bridge_organization_invites
      where organization_id=${actor.organizationId}::uuid and lower(email)=${email}
      and accepted_at is null and revoked_at is null and expires_at>now() limit 1
    `;
    if(existing.length) throw new Error("An active invitation already exists for this email");
    const rows=await sql<{id:string}>`
      insert into bridge_organization_invites(organization_id,email,membership_role,token_hash,invited_by,expires_at)
      values(${actor.organizationId}::uuid,${email},${data.role},${hash},${actor.userId},${expires.toISOString()})
      returning id::text as id
    `;
    const id=rows[0]?.id;
    if(!id) throw new Error("Invitation could not be created");
    const inviteUrl=new URL("/studio/accept-invite",bridgeEnv.appUrl());
    inviteUrl.searchParams.set("token",token);
    try {
      const {formatBrandedEmailHtml,sendTransactionalEmail}=await import("./mail.server");
      const subject="Invitation to join a Crayons Bridge Studio";
      await sendTransactionalEmail({to:email,subject,
        text:`You have been invited to join a Crayons Bridge Studio as ${data.role}. This single-use invitation expires in 7 days. Open: ${inviteUrl.toString()}`,
        html:formatBrandedEmailHtml(subject,`<p>You have been invited to join a Crayons Bridge Studio as <strong>${data.role}</strong>.</p><p>This single-use invitation expires in 7 days and can only be accepted by the invited email address.</p>`,{label:"Accept Studio invitation",url:inviteUrl.toString()}),
        category:"studio_member_invitation"});
    } catch(error) {
      await sql`update bridge_organization_invites set revoked_at=now() where id=${id}::uuid and accepted_at is null`;
      throw new Error("Invitation email could not be delivered. No active invitation was left behind.");
    }
    await writeAudit({actorUserId:actor.userId,action:"studio.member_invited",entityType:"bridge_organization_invite",entityId:id,
      metadata:{email,role:data.role,expiresAt:expires.toISOString(),delivery:"sent"}},sql);
    return {inviteId:id,expiresAt:expires.toISOString(),delivered:true};
  });

export const acceptStudioInvitation = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator(z.object({ token:z.string().min(32).max(256) }))
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(actor.internalRole || actor.accountType!=="studio") throw new Error("Verified Studio account required");
    const hash=createHash("sha256").update(data.token).digest("hex");
    const sql=await getSql();
    return sql.transaction(async tx=>{
      const rows=await tx<{id:string;organization_id:string;email:string;membership_role:string;invited_by:string}>`
        select id::text as id,organization_id::text as organization_id,email,membership_role,invited_by
        from bridge_organization_invites where token_hash=${hash} and accepted_at is null and revoked_at is null and expires_at>now() for update
      `;
      const inv=rows[0];
      if(!inv || inv.email.toLowerCase()!==actor.email.toLowerCase()) throw new Error("Invitation invalid, expired, or email mismatch");
      const org=await tx<{status:string}>`select status from bridge_organizations where id=${inv.organization_id}::uuid`;
      if(org[0]?.status!=="active") throw new Error("Studio organization is not active");
      const active=await tx<{organization_id:string}>`
        select organization_id::text as organization_id from bridge_organization_memberships where user_id=${actor.userId} and status='active' limit 1
      `;
      if(active[0] && active[0].organization_id!==inv.organization_id) throw new Error("Account already belongs to another active Studio organization");
      await tx`
        insert into bridge_organization_memberships(organization_id,user_id,membership_role,status,created_by)
        values(${inv.organization_id}::uuid,${actor.userId},${inv.membership_role},'active',${inv.invited_by})
        on conflict(organization_id,user_id) do update set membership_role=excluded.membership_role,status='active',updated_at=now()
      `;
      await tx`update bridge_profiles set organization_id=${inv.organization_id}::uuid,updated_at=now() where user_id=${actor.userId}`;
      await tx`update bridge_organization_invites set accepted_at=now() where id=${inv.id}::uuid`;
      await writeAudit({actorUserId:actor.userId,action:"studio.invitation_accepted",entityType:"bridge_organization_invite",entityId:inv.id,
        metadata:{organizationId:inv.organization_id,role:inv.membership_role}},tx);
      return {accepted:true,organizationId:inv.organization_id,role:inv.membership_role};
    });
  });

export const changeStudioMemberRole = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator(z.object({userId:z.string().min(1).max(255),role:z.enum(ROLES)}))
  .handler(async ({context,data})=>{
    assertNotDevUser(context.userId);
    const {actor,sql,role}=await manager(context.userId);
    if(data.userId===actor.userId) throw new Error("Cannot change your own role");
    if(data.role==="admin" && role!=="owner") throw new Error("Only owner can grant admin");
    await sql.transaction(async tx=>{
      const rows=await tx<{membership_role:string}>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${data.userId} and status='active' for update
      `;
      const current=rows[0]?.membership_role;
      if(!current || current==="owner") throw new Error("Member not found or owner protected");
      if(current==="admin" && role!=="owner") throw new Error("Only owner can change an admin");
      await tx`update bridge_organization_memberships set membership_role=${data.role},updated_at=now()
        where organization_id=${actor.organizationId}::uuid and user_id=${data.userId} and status='active'`;
      await writeAudit({actorUserId:actor.userId,action:"studio.member_role_changed",entityType:"bridge_organization_membership",entityId:data.userId,
        metadata:{organizationId:actor.organizationId,from:current,to:data.role}},tx);
    });
    return {updated:true};
  });

export const revokeStudioMember = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator(z.object({userId:z.string().min(1).max(255)}))
  .handler(async ({context,data})=>{
    assertNotDevUser(context.userId);
    const {actor,sql,role}=await manager(context.userId);
    if(data.userId===actor.userId) throw new Error("Transfer ownership before leaving the Studio");
    await sql.transaction(async tx=>{
      const rows=await tx<{membership_role:string}>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${data.userId} and status='active' for update
      `;
      const current=rows[0]?.membership_role;
      if(!current || current==="owner") throw new Error("Member not found or owner protected");
      if(current==="admin" && role!=="owner") throw new Error("Only owner can revoke an admin");
      await tx`update bridge_organization_memberships set status='removed',updated_at=now()
        where organization_id=${actor.organizationId}::uuid and user_id=${data.userId}`;
      await tx`update bridge_profiles set organization_id=null,updated_at=now()
        where user_id=${data.userId} and organization_id=${actor.organizationId}::uuid`;
      await writeAudit({actorUserId:actor.userId,action:"studio.member_revoked",entityType:"bridge_organization_membership",entityId:data.userId,
        metadata:{organizationId:actor.organizationId,previousRole:current}},tx);
    });
    return {revoked:true};
  });

export const transferStudioOwnership = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator(z.object({newOwnerUserId:z.string().min(1).max(255)}))
  .handler(async ({context,data})=>{
    assertNotDevUser(context.userId);
    const {actor,sql}=await manager(context.userId,["owner"]);
    if(data.newOwnerUserId===actor.userId) throw new Error("Choose another active admin");
    await sql.transaction(async tx=>{
      const currentOwner=await tx<{membership_role:string}>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active' for update
      `;
      if(currentOwner[0]?.membership_role!=="owner") throw new Error("Current owner membership changed; refresh and retry");
      const rows=await tx<{membership_role:string}>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${data.newOwnerUserId} and status='active' for update
      `;
      if(rows[0]?.membership_role!=="admin") throw new Error("Ownership transfers only to an active Studio admin");
      await tx`update bridge_organization_memberships set membership_role='admin',updated_at=now()
        where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active'`;
      await tx`update bridge_organization_memberships set membership_role='owner',updated_at=now()
        where organization_id=${actor.organizationId}::uuid and user_id=${data.newOwnerUserId} and status='active'`;
      await writeAudit({actorUserId:actor.userId,action:"studio.ownership_transferred",entityType:"bridge_organization",entityId:actor.organizationId!,
        metadata:{fromUserId:actor.userId,toUserId:data.newOwnerUserId}},tx);
    });
    return {transferred:true};
  });
