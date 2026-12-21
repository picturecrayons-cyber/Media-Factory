import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { writeAudit } from "./audit";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { bridgeEnv } from "./env";
import { resolveBridgeCanonicalOrigin } from "./origin";
import type { Actor } from "./rbac";
import { APPROVED_LOOP_TVOD_TITLE_IDS } from "./workflow-policy";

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
 *
 * Safety rules (review fixes):
 * - Owner status (owner/invitee PII) and assignment are Super Admin only,
 *   enforced in the server handlers, not just the /admin route gate.
 * - Only the LATEST pending invite per title can be claimed, and only if
 *   no assignment/claim happened after it — a superseded invite can never
 *   reclaim ownership.
 * - bridge_audit_logs.metadata is a text column holding JSON; always cast
 *   with ::jsonb before applying JSON operators.
 * - Studio assignment sets owner_organization_id (null for creators) so
 *   the previous Studio's members lose access on transfer.
 * - Reassignment is blocked while an open licence proposal/licence is tied
 *   to a different owner, so a former owner can never accept a stale
 *   proposal; resolve/expire that licence first, then reassign and issue
 *   a fresh proposal to the new owner.
 * - The founder dual-capability account (independent_creator + super_admin)
 *   may be assigned as cinema owner; other internal accounts may not.
 */

function assertSuperAdmin(actor: Actor) {
  if (!actor.emailVerified) throw new Error("Email verification required");
  if (actor.internalRole !== "super_admin") throw new Error("Forbidden");
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function mail(opts: { to: string; subject: string; text: string }) {
  const { sendBridgeMail } = await import("./mail.server");
  // sendBridgeMail's default HTML renderer embeds text unescaped, so pass
  // an explicitly escaped HTML body for any dynamic values.
  const html = `<p>${escapeHtml(opts.text).replaceAll("\n", "<br>")}</p>`;
  return sendBridgeMail({ ...opts, html });
}

async function openLicenceOwner(sql: Sql, titleId: string) {
  const rows = await sql<{ owner_user_id: string; status: string }>`
    select owner_user_id, status from bridge_title_licenses
    where title_id = ${titleId}
      and status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED','APPROVED','AUTHORIZED','SUSPENDED')
    order by created_at desc limit 1
  `;
  return rows[0] ?? null;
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
  // Only the latest pending invite per title, with no assignment/claim after it.
  const pending = await sql<{ entity_id: string }>`
    select latest.entity_id
    from (
      select distinct on (entity_id) entity_id, created_at,
             lower(metadata::jsonb->>'email') as invite_email
      from bridge_audit_logs
      where action = 'owner.assignment_pending'
        and entity_type = 'bridge_title'
      order by entity_id, created_at desc
    ) latest
    where latest.invite_email = ${normalized}
      and not exists (
        select 1 from bridge_audit_logs later
        where later.entity_type = 'bridge_title'
          and later.entity_id = latest.entity_id
          and later.action in ('owner.assigned', 'owner.assignment_claimed')
          and later.created_at > latest.created_at
      )
  `;
  if (!pending.length) return 0;
  // Reject staff profiles (except founder dual-capability) claiming invites.
  const claimant = await sql<{ internal_role: string | null }>`
    select internal_role from bridge_profiles where user_id = ${bridgeUserId} limit 1
  `;
  const role = claimant[0]?.internal_role ?? null;
  if (role && !(role === "super_admin" && accountType === "independent_creator")) return 0;
  let organizationId: string | null = null;
  if (accountType === "studio") {
    try {
      const profiles = await sql<{ organization_id: string | null }>`
        select organization_id from bridge_profiles where user_id = ${bridgeUserId} limit 1
      `;
      organizationId = profiles[0]?.organization_id ?? null;
    } catch {
      organizationId = null; // optional Studio organization schema absent
    }
  }
  let claimed = 0;
  for (const row of pending) {
    // Serialize against concurrent assignment: lock the title row, then
    // re-verify this invite is still the latest with no later assignment.
    await sql`select id from bridge_titles where id = ${row.entity_id} for update`;
    const stillActive = await sql<{ entity_id: string }>`
      select latest.entity_id
      from (
        select distinct on (entity_id) entity_id, created_at,
               lower(metadata::jsonb->>'email') as invite_email
        from bridge_audit_logs
        where action = 'owner.assignment_pending'
          and entity_type = 'bridge_title' and entity_id = ${row.entity_id}
        order by entity_id, created_at desc
      ) latest
      where latest.invite_email = ${normalized}
        and not exists (
          select 1 from bridge_audit_logs later
          where later.entity_type = 'bridge_title'
            and later.entity_id = latest.entity_id
            and later.action in ('owner.assigned', 'owner.assignment_claimed')
            and later.created_at > latest.created_at
        )
    `;
    if (!stillActive[0]) continue;
    const licence = await openLicenceOwner(sql, row.entity_id);
    if (licence && licence.owner_user_id !== bridgeUserId) continue;
    const updated = await sql<{ id: string }>`
      update bridge_titles
      set owner_user_id = ${bridgeUserId},
          owner_account_type = ${accountType},
          owner_organization_id = ${organizationId},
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
    assertSuperAdmin(actor);
    const sql = await getSql();
    const mergeColumn = await sql<{ exists: boolean }>`
      select exists (
        select 1 from information_schema.columns
        where table_name = 'bridge_titles' and column_name = 'merged_into_title_id'
      ) as exists
    `;
    const hasMergeColumn = Boolean(mergeColumn[0]?.exists);
    const rows = await sql<{
      title_id: string;
      title_name: string;
      owner_user_id: string;
      owner_email: string | null;
      owner_name: string | null;
      owner_company: string | null;
      email_verified: boolean | null;
      licence_status: string | null;
      licence_updated_at: string | null;
      pending_email: string | null;
      pending_name: string | null;
    }>`
      select t.id as title_id, t.name as title_name, t.owner_user_id,
             p.email as owner_email, p.display_name as owner_name,
             p.organization_name as owner_company, p.email_verified,
             (select l.status from bridge_title_licenses l
               where l.title_id = t.id order by l.created_at desc limit 1) as licence_status,
             (select coalesce(l.updated_at, l.created_at)::text from bridge_title_licenses l
               where l.title_id = t.id order by l.created_at desc limit 1) as licence_updated_at,
             (select a.metadata::jsonb->>'email' from bridge_audit_logs a
               where a.action = 'owner.assignment_pending'
                 and a.entity_type = 'bridge_title' and a.entity_id = t.id
                 and not exists (
                   select 1 from bridge_audit_logs later
                   where later.entity_type = 'bridge_title'
                     and later.entity_id = t.id
                     and later.action in ('owner.assigned', 'owner.assignment_claimed')
                     and later.created_at > a.created_at
                 )
               order by a.created_at desc limit 1) as pending_email,
             (select a.metadata::jsonb->>'name' from bridge_audit_logs a
               where a.action = 'owner.assignment_pending'
                 and a.entity_type = 'bridge_title' and a.entity_id = t.id
                 and not exists (
                   select 1 from bridge_audit_logs later
                   where later.entity_type = 'bridge_title'
                     and later.entity_id = t.id
                     and later.action in ('owner.assigned', 'owner.assignment_claimed')
                     and later.created_at > a.created_at
                 )
               order by a.created_at desc limit 1) as pending_name
      from bridge_titles t
      left join bridge_profiles p on p.user_id = t.owner_user_id
      where (${hasMergeColumn} = false or t.merged_into_title_id is null)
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
        licenceUpdatedAt: r.licence_updated_at,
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
    assertSuperAdmin(actor);
    const sql = await getSql();
    const email = data.email.trim().toLowerCase();
    const titles = await sql<{ id: string; name: string; owner_user_id: string }>`
      select id, name, owner_user_id from bridge_titles where id = ${data.titleId} limit 1
    `;
    const title = titles[0];
    if (!title) throw new Error("Title not found");
    if (!APPROVED_LOOP_TVOD_TITLE_IDS.has(data.titleId)) {
      throw new Error(
        "Cinema owner assignment is currently limited to the three production films with a Loop licence path",
      );
    }

    const profiles = await sql<{
      user_id: string;
      account_type: string;
      internal_role: string | null;
      organization_id: string | null;
    }>`
      select user_id, account_type, internal_role,
             (to_jsonb(bridge_profiles)->>'organization_id') as organization_id
      from bridge_profiles where lower(email) = ${email} limit 1
    `;
    const profile = profiles[0];
    const origin = resolveBridgeCanonicalOrigin(bridgeEnv.appUrl());

    if (profile) {
      const founderDualCapability =
        profile.internal_role === "super_admin" && profile.account_type === "independent_creator";
      if (profile.internal_role && !founderDualCapability) {
        throw new Error("That email belongs to an internal Bridge account and cannot be a cinema owner");
      }
      if (profile.account_type !== "independent_creator" && profile.account_type !== "studio") {
        throw new Error("That account type cannot own titles; ask the owner to use a Creator/Studio account");
      }
      await sql.transaction(async (tx) => {
        // Lock title row (proposal creation takes the same lock) and recheck
        // open licence inside the transaction before transferring ownership.
        await tx`select id from bridge_titles where id = ${data.titleId} for update`;
        {
          // Always check: ownership may have changed since the initial read.
          const licence = await openLicenceOwner(tx, data.titleId);
          if (licence && licence.owner_user_id !== profile.user_id) {
            throw new Error(
              `This title has an open licence (${licence.status.replaceAll("_", " ")}) tied to the current owner. ` +
                "Resolve or expire that licence before reassigning ownership, then issue a fresh proposal to the new owner.",
            );
          }
        }
        await tx`
          update bridge_titles
          set owner_user_id = ${profile.user_id},
              owner_account_type = ${profile.account_type},
              owner_organization_id = ${profile.account_type === "studio" ? profile.organization_id : null},
              updated_at = now()
          where id = ${data.titleId}
        `;
        await writeAudit({
          actorUserId: context.userId,
          action: "owner.assigned",
          entityType: "bridge_title",
          entityId: data.titleId,
          metadata: { email, name: data.name, company: data.company ?? null, ownerUserId: profile.user_id },
        }, tx);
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
