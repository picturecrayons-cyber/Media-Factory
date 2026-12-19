import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { writeAudit } from "./audit";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";
import { bridgeEnv } from "./env";
import { resolveBridgeCanonicalOrigin } from "./origin";

/**
 * Cinema-owner assignment workflow.
 *
 * Super Admin assigns a film to a cinema owner by email. If that email
 * already has a Bridge profile, ownership is assigned immediately. If not,
 * a pending assignment is audit-logged and the owner is emailed a signup
 * link; when they complete onboarding with the same verified email, the
 * pending assignment is claimed (see claimPendingOwnerAssignments, called
 * from completeOnboarding). Owners gain only their own title scope — they
 * cannot validate rights or publish; those gates are unchanged.
 */

async function mail(opts: { to: string; subject: string; text: string }) {
  const { sendBridgeMail } = await import("./mail.server");
  return sendBridgeMail(opts);
}

export async function claimPendingOwnerAssignments(
  sql: Sql,
  email: string,
  bridgeUserId: string,
  accountType: string,
) {
  if (accountType !== "independent_creator" && accountType !== "studio") return 0;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return 0;
  const pending = await sql<{ entity_id: string }>`
    select distinct entity_id
    from bridge_audit_logs
    where action = 'owner.assignment_pending'
      and entity_type = 'bridge_title'
      and lower(metadata->>'email') = ${normalized}
  `;
  let claimed = 0;
  for (const row of pending) {
    const already = await sql<{ id: string }>`
      select id from bridge_audit_logs
      where action = 'owner.assignment_claimed'
        and entity_type = 'bridge_title'
        and entity_id = ${row.entity_id}
        and lower(metadata->>'email') = ${normalized}
      limit 1
    `;
    if (already[0]) continue;
    const updated = await sql<{ id: string }>`
      update bridge_titles
      set owner_user_id = ${bridgeUserId},
          owner_account_type = ${accountType},
          updated_at = now()
      where id = ${row.entity_id}
      returning id
    `;
    if (updated[0]) {
      claimed += 1;
      await writeAudit(
        {
          actorUserId: bridgeUserId,
          action: "owner.assignment_claimed",
          entityType: "bridge_title",
          entityId: row.entity_id,
          metadata: { email: normalized },
        },
        sql,
      );
    }
  }
  return claimed;
}

export const listTitleOwnerStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.read_catalog");
    const sql = await getSql();
    const rows = await sql<{
      title_id: string;
      title_name: string;
      owner_user_id: string;
      owner_email: string | null;
      owner_name: string | null;
      owner_company: string | null;
      email_verified: boolean | null;
      licence_status: string | null;
      pending_email: string | null;
      pending_name: string | null;
    }>`
      select t.id as title_id, t.name as title_name, t.owner_user_id,
             p.email as owner_email, p.display_name as owner_name,
             p.organization_name as owner_company, p.email_verified,
             (select l.status from bridge_title_licenses l
               where l.title_id = t.id order by l.created_at desc limit 1) as licence_status,
             (select a.metadata->>'email' from bridge_audit_logs a
               where a.action = 'owner.assignment_pending'
                 and a.entity_type = 'bridge_title' and a.entity_id = t.id
               order by a.created_at desc limit 1) as pending_email,
             (select a.metadata->>'name' from bridge_audit_logs a
               where a.action = 'owner.assignment_pending'
                 and a.entity_type = 'bridge_title' and a.entity_id = t.id
               order by a.created_at desc limit 1) as pending_name
      from bridge_titles t
      left join bridge_profiles p on p.user_id = t.owner_user_id
      where t.merged_into_title_id is null
      order by t.updated_at desc
      limit 200
    `;
    return {
      titles: rows.map((r) => ({
        titleId: r.title_id,
        titleName: r.title_name,
        ownerUserId: r.owner_user_id,
        ownerEmail: r.owner_email,
        ownerName: r.owner_name,
        ownerCompany: r.owner_company,
        emailVerified: Boolean(r.email_verified),
        licenceStatus: r.licence_status,
        pendingEmail: r.pending_email,
        pendingName: r.pending_name,
      })),
    };
  });

export const assignTitleOwner = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      titleId: z.string().min(1),
      email: z.string().email(),
      name: z.string().min(1).max(120),
      company: z.string().max(160).optional(),
      resend: z.boolean().optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "users.invite_internal");
    const sql = await getSql();
    const email = data.email.trim().toLowerCase();
    const titles = await sql<{ id: string; name: string }>`
      select id, name from bridge_titles where id = ${data.titleId} limit 1
    `;
    const title = titles[0];
    if (!title) throw new Error("Title not found");

    const profiles = await sql<{ user_id: string; account_type: string; internal_role: string | null }>`
      select user_id, account_type, internal_role
      from bridge_profiles where lower(email) = ${email} limit 1
    `;
    const profile = profiles[0];
    const origin = resolveBridgeCanonicalOrigin(bridgeEnv.appUrl());

    if (profile) {
      if (profile.internal_role) {
        throw new Error("That email belongs to an internal Bridge account and cannot be a cinema owner");
      }
      if (profile.account_type !== "independent_creator" && profile.account_type !== "studio") {
        throw new Error("That account type cannot own titles; ask the owner to use a Creator/Studio account");
      }
      await sql`
        update bridge_titles
        set owner_user_id = ${profile.user_id},
            owner_account_type = ${profile.account_type},
            updated_at = now()
        where id = ${data.titleId}
      `;
      await writeAudit({
        actorUserId: context.userId,
        action: "owner.assigned",
        entityType: "bridge_title",
        entityId: data.titleId,
        metadata: { email, name: data.name, company: data.company ?? null, ownerUserId: profile.user_id },
      });
      await mail({
        to: email,
        subject: `You are the cinema owner for ${title.name} on Crayons Bridge`,
        text: `Hello ${data.name},\n\n${title.name} has been assigned to your Crayons Bridge owner account.\nSign in to review the publish readiness checklist, accept the licence, and request publish to Loop:\n${origin}/workspace\n`,
      });
      return { status: "assigned" as const };
    }

    await writeAudit({
      actorUserId: context.userId,
      action: "owner.assignment_pending",
      entityType: "bridge_title",
      entityId: data.titleId,
      metadata: { email, name: data.name, company: data.company ?? null, resend: Boolean(data.resend) },
    });
    await mail({
      to: email,
      subject: `Open your cinema owner account for ${title.name} on Crayons Bridge`,
      text: `Hello ${data.name},\n\nYou are invited as the cinema owner for ${title.name} on Crayons Bridge.\nCreate your account with this email address (${email}), choose Creator or Studio, and the film will appear in your owner dashboard:\n${origin}/signup\n\nAfter signup you can review the publish readiness checklist, accept the licence, and request publish to Loop.\n`,
    });
    return { status: "invited" as const };
  });
