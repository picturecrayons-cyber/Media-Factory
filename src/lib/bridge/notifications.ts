import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { hasPermission } from "./rbac";
import { requireVerifiedActor } from "./session";
import { isObviousTestTitle } from "./test-title";
import { reconcileOwnerNotifications, type OwnerTitleWorkflow } from "./owner-notification-reconciliation";

export type RoleNotification = {
  id: string;
  category: string;
  title: string;
  message: string;
  target_path: string;
  read_at: string | null;
  created_at: string;
  // Internal queue items clear themselves once the underlying action is
  // done, so they carry no read state and cannot be marked read.
  markable: boolean;
  actionNeeded: boolean;
  // Direct one-click command (Abijith 2026-12-19): backend decides the
  // exact action + deep target, user never hunts through desks.
  ctaLabel: string;
  source_type?: string | null;
  source_id?: string | null;
};

function inboxCta(category: string, title: string, targetPath: string): string {
  const text = `${category} ${title}`.toLowerCase();
  if (text.includes("agreement") && (text.includes("sign") || text.includes("ready"))) return "Check & sign";
  if (text.includes("licence") || text.includes("license")) return "Review licence";
  if (text.includes("publish")) return "Open publish";
  if (text.includes("quote") || text.includes("enquir")) return "Reply";
  if (text.includes("paid")) return "View account";
  if (targetPath.startsWith("/title/")) return "Open film";
  return "Open";
}

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

// Role-aware at-a-glance feed.
// - Creator / cinema owner (external): their own bridge_notifications inbox,
//   scoped to recipient_user_id = signed-in user.
// - Internal roles (Super Admin, admin, QC, legal, ...): action queues
//   derived live from real records, each gated by the same permission that
//   guards the underlying work. Nothing is shown for a queue the role
//   cannot act on, and no other user's inbox is ever read.
export const getRoleNotifications = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();

    if (!actor.internalRole) {
      const rows = await sql<{
        id: string; category: string; title: string; message: string;
        target_path: string; read_at: string | Date | null; created_at: string | Date;
        source_type: string | null; source_id: string | null;
      }>`select id,category,title,message,target_path,read_at,created_at,source_type,source_id
        from bridge_notifications
        where recipient_user_id=${actor.userId}
          and (read_at is null or id in (
            select id from bridge_notifications
            where recipient_user_id=${actor.userId} and read_at is not null
            order by created_at desc limit 100
          ))
        order by created_at desc`;
      const mapped: RoleNotification[] = rows.map((row) => ({
        id: row.id,
        category: row.category,
        title: row.title,
        message: row.message,
        target_path: row.target_path,
        read_at: row.read_at ? iso(row.read_at) : null,
        created_at: iso(row.created_at),
        markable: true,
        actionNeeded: false,
        ctaLabel: inboxCta(row.category, row.title, row.target_path),
        source_type: row.source_type,
        source_id: row.source_id,
      }));
      const titleIds = [...new Set(mapped
        .filter((row) => row.source_type === "bridge_title" && row.source_id)
        .map((row) => row.source_id as string))];
      const workflows = titleIds.length
        ? await sql<OwnerTitleWorkflow>`
            select t.id as "titleId", t.name as "titleName", l.status as "licenseStatus",
              (
                l.status = 'OWNER_ACCEPTED' and not exists (
                  select 1
                  from bridge_title_document_links dl
                  join bridge_creator_documents d on d.id = dl.document_id
                  left join lateral (
                    select r.decision
                    from bridge_legal_evidence_reviews r
                    where r.title_id = t.id and r.source_kind = 'creator_document'
                      and r.document_id = d.id
                    order by r.reviewed_at desc, r.id desc
                    limit 1
                  ) latest_review on true
                  where dl.title_id = t.id
                    and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
                    and d.document_type = 'OWNERSHIP_CHAIN_OF_TITLE'
                    and d.status = 'VERIFIED' and d.revoked_at is null
                    and coalesce(latest_review.decision, 'PENDING')
                      in ('REQUEST_CHANGES','REJECTED_AS_EVIDENCE')
                )
                or (
                  l.status = 'OWNER_ACCEPTED' and not exists (
                    select 1
                    from bridge_title_document_links dl
                    join bridge_creator_documents d on d.id = dl.document_id
                    where dl.title_id = t.id
                      and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
                      and d.document_type = 'OWNERSHIP_CHAIN_OF_TITLE'
                      and d.status = 'VERIFIED' and d.revoked_at is null
                  )
                )
              ) as "chainOfTitleOwnerActionRequired"
            from bridge_titles t
            join lateral (
              select license.status
              from bridge_title_licenses license
              where license.title_id = t.id and license.owner_user_id = t.owner_user_id
              order by license.updated_at desc, license.created_at desc
              limit 1
            ) l on true
            where t.id = any(${titleIds}::text[])
              and t.owner_user_id = ${actor.userId}
          `
        : [];
      return {
        notifications: reconcileOwnerNotifications(mapped, workflows).map((row): RoleNotification => ({
          ...row,
          read_at: row.read_at,
        })),
      };
    }

    const items: RoleNotification[] = [];
    const push = (item: Omit<RoleNotification, "read_at" | "markable">) =>
      items.push({ ...item, read_at: null, markable: false });

    if (hasPermission(actor, "loop.publish")) {
      const requests = await sql<{
        title_id: string; title_name: string; requested_at: string | Date; metadata: string | null;
      }>`
        select distinct on (a.entity_id)
          a.entity_id as title_id, b.name as title_name,
          a.created_at as requested_at, a.metadata
        from bridge_audit_logs a
        join bridge_titles b on b.id = a.entity_id
        where a.entity_type = 'bridge_title' and a.action = 'loop.publish_requested'
          and not exists (
            select 1 from bridge_audit_logs later
            where later.entity_type = 'bridge_title' and later.entity_id = a.entity_id
              and later.action in ('loop.publish_request_rejected', 'distribution.authorize_loop')
              and later.created_at > a.created_at
          )
        order by a.entity_id, a.created_at desc`;
      for (const row of requests) {
        let note: string | null = null;
        try { note = (JSON.parse(row.metadata || "{}") as { note?: string }).note ?? null; } catch { note = null; }
        push({
          id: `publish-request:${row.title_id}`,
          category: "PUBLISH REQUEST",
          title: `Publish to Loop requested: ${row.title_name}`,
          message: note
            ? `Cinema owner requested publishing. Note: ${note}`
            : "Cinema owner requested publishing — waiting for the Super Admin decision.",
          target_path: `/title/${row.title_id}?stage=Distribution`,
          ctaLabel: "Decide publish",
          created_at: iso(row.requested_at),
          actionNeeded: true,
        });
      }
    }

    if (hasPermission(actor, "title.qc_review")) {
      const rows = await sql<{ id: string; name: string; updated_at: string | Date }>`
        select id,name,updated_at from bridge_titles
        where status='QC_REVIEW' order by updated_at desc`;
      for (const row of rows) {
        push({
          id: `qc-review:${row.id}`,
          category: "QC REVIEW",
          title: `QC review pending: ${row.name}`,
          message: "This title is in QC review and needs a QC decision.",
          target_path: `/title/${row.id}?stage=Prepare`,
          ctaLabel: "QC decide",
          created_at: iso(row.updated_at),
          actionNeeded: true,
        });
      }
    }

    if (hasPermission(actor, "title.rights_review")) {
      const accepted = await sql<{ id: string; title_id: string; title_name: string; updated_at: string | Date }>`
        select l.id,l.title_id,t.name as title_name,l.updated_at
        from bridge_title_licenses l
        join bridge_titles t on t.id = l.title_id
        where l.status='OWNER_ACCEPTED' order by l.updated_at desc`;
      for (const row of accepted) {
        push({
          id: `legal-approval:${row.id}`,
          category: "LEGAL APPROVAL",
          title: `Legal approval pending: ${row.title_name}`,
          message: "The owner accepted the licence. Legal approval is still pending before the rights grant becomes VALID.",
          target_path: `/title/${row.title_id}?stage=Business`,
          ctaLabel: "Legal approve",
          created_at: iso(row.updated_at),
          actionNeeded: true,
        });
      }
      const rights = await sql<{ id: string; name: string; updated_at: string | Date }>`
        select t.id,t.name,t.updated_at from bridge_titles t
        where t.status='RIGHTS_REVIEW'
          and not exists (
            select 1 from bridge_title_licenses l
            where l.title_id = t.id and l.status='OWNER_ACCEPTED'
          )
        order by t.updated_at desc`;
      for (const row of rights) {
        push({
          id: `rights-review:${row.id}`,
          category: "RIGHTS REVIEW",
          title: `Rights review pending: ${row.name}`,
          message: "This title is in rights review — rights grant / chain-of-title clearance is still open.",
          target_path: `/title/${row.id}?stage=Business`,
          ctaLabel: "Open rights",
          created_at: iso(row.updated_at),
          actionNeeded: true,
        });
      }
    }

    if (hasPermission(actor, "title.license")) {
      const waiting = await sql<{ id: string; title_id: string; title_name: string; updated_at: string | Date }>`
        select l.id,l.title_id,t.name as title_name,l.updated_at
        from bridge_title_licenses l
        join bridge_titles t on t.id = l.title_id
        where l.status='PENDING_OWNER_ACCEPTANCE' order by l.updated_at desc`;
      for (const row of waiting) {
        push({
          id: `owner-acceptance:${row.id}`,
          category: "LICENSING",
          title: `Waiting for owner acceptance: ${row.title_name}`,
          message: "A licence draft was created; the cinema owner still has to accept the exact terms.",
          target_path: `/title/${row.title_id}?stage=Business`,
          ctaLabel: "View agreement",
          created_at: iso(row.updated_at),
          actionNeeded: false,
        });
      }
      const preparing = await sql<{ id: string; name: string; created_at: string | Date }>`
        select id,name,created_at from bridge_titles
        where status in ('UPLOADING','PREPARING') order by created_at desc`;
      for (const row of preparing) {
        push({
          id: `submission:${row.id}`,
          category: "SUBMISSION",
          title: `New submission in preparation: ${row.name}`,
          message: "A submitted title is still in upload/preparation, before QC review.",
          target_path: `/title/${row.id}?stage=Prepare`,
          ctaLabel: "Check files",
          created_at: iso(row.created_at),
          actionNeeded: false,
        });
      }
    }

    // Internal users also receive stored inbox rows addressed to them
    // personally (e.g. buyer interest in a mapped story concept). Merge
    // their own unread/recent inbox so those notifications actually show.
    const inbox = await sql<{
      id: string; category: string; title: string; message: string;
      target_path: string; read_at: string | Date | null; created_at: string | Date;
    }>`select id,category,title,message,target_path,read_at,created_at
      from bridge_notifications
      where recipient_user_id=${actor.userId}
      order by created_at desc limit 50`.catch(() => []);
    for (const row of inbox) {
      items.push({
        id: row.id,
        category: row.category,
        title: row.title,
        message: row.message,
        target_path: row.target_path,
        read_at: row.read_at ? iso(row.read_at) : null,
        created_at: iso(row.created_at),
        markable: true,
        actionNeeded: !row.read_at,
        ctaLabel: inboxCta(row.category, row.title, row.target_path),
      });
    }
    if (actor.internalRole === "super_admin") {
      // Unified submission flow: new Creator/Studio submissions land in
      // the Super Admin inbox until routed to a channel.
      const submissions = await sql<{ id: string; name: string; created_at: string | Date }>`
        select distinct on (b.id) b.id, b.name, a.created_at
        from bridge_audit_logs a
        join bridge_titles b on b.id = a.entity_id
        where a.entity_type = 'bridge_title'
          and a.action in ('title.rights_ready_submission.create', 'title.public_submission')
          and b.status = 'DRAFT'
          and not exists (
            select 1 from bridge_audit_logs routed
            where routed.entity_type = 'bridge_title' and routed.entity_id = b.id
              and routed.action in ('channel.listed', 'distribution.authorize_loop')
          )
        order by b.id, a.created_at desc`;
      for (const row of submissions.filter((r) => !isObviousTestTitle(r.name))) {
        push({
          id: `channel-submission:${row.id}`,
          category: "NEW SUBMISSION",
          title: `New submission waiting: ${row.name}`,
          message: "Review completeness, then route it to Loop, Buyers or Investors.",
          target_path: "/admin/channels",
          ctaLabel: "Review & route",
          created_at: iso(row.created_at),
          actionNeeded: true,
        });
      }
      const readyToRoute = await sql<{ id: string; name: string; updated_at: string | Date }>`
        select b.id, b.name, b.updated_at from bridge_titles b
        where b.synopsis <> '' and b.language <> '' and b.year is not null
          and b.runtime_minutes is not null and b.poster_key is not null and b.master_key is not null
          and exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
            and g.window_start is not null and g.window_end is not null
            and g.window_start <= now() and g.window_end > now())
          and exists(select 1 from bridge_legal_cases lc
            join bridge_rights_grants g on g.id::text = lc.evidence->0->>'grantId'
            where lc.title_id = b.id and lc.status = 'APPROVED' and g.title_id = b.id
              and g.status = 'VALID' and g.window_start is not null and g.window_end is not null
              and g.window_start <= now() and g.window_end > now())
          and exists(select 1 from bridge_qc_cases q where q.title_id = b.id and q.status = 'PASSED'
            and q.reviewer_findings->0->>'masterKey' = b.master_key
            and q.reviewer_findings->0->>'posterKey' = b.poster_key
            and not exists(select 1 from bridge_qc_cases q2 where q2.title_id = b.id
              and q2.created_at > q.created_at))
          and not exists (
            select 1 from bridge_loop_publications lp
            join loop_titles lt on lt.id = lp.loop_title_id
            where lp.bridge_title_id = b.id and lt.published
          )
        order by b.updated_at desc limit 50`;
      for (const row of readyToRoute.filter((r) => !isObviousTestTitle(r.name))) {
        push({
          id: `ready-to-route:${row.id}`,
          category: "READY TO ROUTE",
          title: `Ready to route: ${row.name}`,
          message: "Auto-check passed: rights/legal/QC clear, not yet on Loop. Decide Loop / Buyers / Investors.",
          target_path: "/admin/channels",
          ctaLabel: "Route film",
          created_at: iso(row.updated_at),
          actionNeeded: true,
        });
      }
      // Private-channel queues exist only after the channel migration.
      try {
        const access = await sql<{ user_id: string; channel: string; requested_at: string | Date; display_name: string | null }>`
          select a.user_id, a.channel, a.requested_at, p.display_name
          from bridge_channel_access a
          left join bridge_profiles p on p.user_id = a.user_id
          where a.status = 'pending' order by a.requested_at desc`;
        for (const row of access) {
          push({
            id: `channel-access:${row.user_id}:${row.channel}`,
            category: "CHANNEL ACCESS",
            title: `${row.channel === "buyer" ? "Buyer" : "Investor"} access request: ${row.display_name ?? row.user_id}`,
            message: "Approve or reject private listing access.",
            target_path: "/admin/channels",
            ctaLabel: "Decide access",
            created_at: iso(row.requested_at),
            actionNeeded: true,
          });
        }
        const enquiries = await sql<{ id: string; title_name: string; channel: string; created_at: string | Date }>`
          select e.id, b.name as title_name, e.channel, e.created_at
          from bridge_channel_enquiries e
          join bridge_titles b on b.id = e.title_id
          where e.status = 'new' order by e.created_at desc limit 50`;
        for (const row of enquiries) {
          push({
            id: `channel-enquiry:${row.id}`,
            category: "CHANNEL ENQUIRY",
            title: `${row.channel === "buyer" ? "Buyer" : "Investor"} enquiry: ${row.title_name}`,
            message: "A private-channel enquiry is waiting.",
            target_path: "/admin/channels",
            ctaLabel: "Reply",
            created_at: iso(row.created_at),
            actionNeeded: true,
          });
        }
      } catch {
        // Channel tables not migrated yet — queues appear after migration.
      }
    }

    items.sort((a, b) => {
      if (a.actionNeeded !== b.actionNeeded) return a.actionNeeded ? -1 : 1;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
    return { notifications: items };
  });

// Bulk mark-read for the signed-in user's own inbox: a single update,
// scoped to recipient_user_id, covering every unread row (including any
// older than the latest page shown in the panel).
export const markAllOwnNotificationsRead = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    await sql`update bridge_notifications set read_at=now()
      where recipient_user_id=${actor.userId} and read_at is null`;
    return { ok: true };
  });
