import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import type { InternalRole } from "./types";
import { writeAudit } from "./audit";

export type BridgeNotificationInput = {
  eventKey: string;
  recipientUserId: string;
  category: "service" | "submission" | "legal" | "licensing" | "finance" | "investment" | "delivery" | "account";
  title: string;
  message: string;
  targetPath: string;
  sourceType: string;
  sourceId: string;
  sendEmail?: boolean;
};

export async function recordBridgeNotification(sql: Sql, input: BridgeNotificationInput) {
  if (!input.eventKey.trim() || !input.recipientUserId.trim()) throw new Error("Notification identity is required");
  const id = randomUUID();
  const inserted = await sql.query<{ id: string }>(
    `insert into public.bridge_notifications
      (id,event_key,recipient_user_id,category,title,message,target_path,source_type,source_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (event_key) do nothing
     returning id`,
    [id,input.eventKey,input.recipientUserId,input.category,input.title.slice(0,160),input.message.slice(0,2000),input.targetPath,input.sourceType,input.sourceId],
  );
  if (!inserted[0]) return { id: null, queuedEmail: false as const };
  let queuedEmail = false;
  if (input.sendEmail) {
    const profiles = await sql.query<{ email: string }>(
      "select email from public.bridge_profiles where user_id=$1 and email_verified=true limit 1",
      [input.recipientUserId],
    );
    const email = profiles[0]?.email?.trim();
    if (email) {
      const emailRows = await sql.query<{ id: string }>(
        `insert into public.bridge_notification_outbox(event_key,recipient_email,subject,text_body)
         values ($1,$2,$3,$4) on conflict (event_key) do nothing returning id`,
        [`bridge-notification:${input.eventKey}:${input.recipientUserId}`,email,input.title.slice(0,160),input.message],
      );
      queuedEmail = emailRows.length > 0;
    }
  }
  return { id, queuedEmail };
}

export async function notifyBridgeRoles(sql: Sql, roles: InternalRole[], input: Omit<BridgeNotificationInput,"recipientUserId">) {
  if (!roles.length) return 0;
  const profiles = await sql.query<{ user_id: string }>(
    "select user_id from public.bridge_profiles where email_verified=true and internal_role=any($1::text[])",
    [roles],
  );
  let created = 0;
  for (const profile of profiles) {
    const result = await recordBridgeNotification(sql, {
      ...input,
      recipientUserId: profile.user_id,
      eventKey: `${input.eventKey}:${profile.user_id}`,
    });
    if (result.id) created += 1;
  }
  return created;
}

export async function dispatchPendingBridgeEmails(sql: Sql, batchSize = 10) {
  const limit = Math.max(1, Math.min(25, Math.floor(batchSize)));
  const claimed = await sql.query<{
    id: string; recipient_email: string; subject: string; text_body: string; html_body: string | null; attempts: number;
  }>(
    `with candidates as (
       select id from public.bridge_notification_outbox
       where next_attempt_at <= now()
         and (status in ('pending','failed')
           or (status='sending' and processing_started_at < now() - interval '10 minutes'))
       order by created_at asc limit $1 for update skip locked
     )
     update public.bridge_notification_outbox o
     set status='sending',attempts=o.attempts+1,processing_started_at=now(),updated_at=now()
     from candidates c where o.id=c.id
     returning o.id,o.recipient_email,o.subject,o.text_body,o.html_body,o.attempts`,
    [limit],
  );
  if (!claimed.length) return { claimed: 0, sent: 0, failed: 0 };
  const { sendTransactionalEmail } = await import("./mail.server");
  let sent = 0;
  let failed = 0;
  for (const item of claimed) {
    try {
      const result = await sendTransactionalEmail({
        to: item.recipient_email, subject: item.subject, text: item.text_body,
        html: item.html_body ?? undefined, category: "bridge_workflow_notification",
      });
      await sql.query(
        `update public.bridge_notification_outbox
         set status='sent',sent_at=now(),provider_message_id=$2,last_error=null,
             processing_started_at=null,updated_at=now() where id=$1::uuid`,
        [item.id,result.messageId ?? null],
      );
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "mail_delivery_failed";
      await sql.query(
        `update public.bridge_notification_outbox
         set status='failed',last_error=$2,
             next_attempt_at=now() + make_interval(mins => least(240,greatest(1,power(2,least(attempts,8))::int))),
             processing_started_at=null,updated_at=now() where id=$1::uuid`,
        [item.id,message.slice(0,500)],
      );
      failed += 1;
    }
  }
  return { claimed: claimed.length, sent, failed };
}

export const listBridgeNotifications = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql.query<{
      id: string; category: string; title: string; message: string; target_path: string;
      source_type: string; source_id: string; read_at: string | Date | null; created_at: string | Date;
    }>(
      `select id,category,title,message,target_path,source_type,source_id,read_at,created_at
       from public.bridge_notifications where recipient_user_id=$1 order by created_at desc limit 100`,
      [actor.userId],
    );
    const notifications = rows.map((row) => ({
      id: row.id, category: row.category, title: row.title, message: row.message,
      targetPath: row.target_path, sourceType: row.source_type, sourceId: row.source_id,
      readAt: row.read_at ? (row.read_at instanceof Date ? row.read_at.toISOString() : String(row.read_at)) : null,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    }));
    return { notifications, unreadCount: notifications.filter((item) => !item.readAt).length };
  });

export const markBridgeNotificationRead = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ notificationId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql.query<{ id: string }>(
      "update public.bridge_notifications set read_at=coalesce(read_at,now()) where id=$1::uuid and recipient_user_id=$2 returning id",
      [data.notificationId,actor.userId],
    );
    if (!rows[0]) throw new Error("Notification not found");
    return { id: rows[0].id, read: true as const };
  });

export const dispatchBridgeNotificationOutbox = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    const sql = await getSql();
    const result = await dispatchPendingBridgeEmails(sql, 25);
    await writeAudit({
      actorUserId: actor.userId, action: "notification.email_outbox_dispatched",
      entityType: "bridge_notification_outbox", entityId: "batch", metadata: result,
    },sql);
    return result;
  });
