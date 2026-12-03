import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import type { Sql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor, type BridgeActor } from "./session";
import { bridgeEnv } from "./env";
import { loadTitle } from "./titles";
import { canMutateTitle } from "./rbac";
import { writeAudit } from "./audit";
import { canResubmitOwnerAdminSubmission, evaluateOwnerAdminSubmissionReadiness } from "./owner-admin-submission-policy";

type IntakeTitle = NonNullable<Awaited<ReturnType<typeof loadTitle>>>;

async function assertOwnerOrActiveStudio(actor: BridgeActor, title: IntakeTitle, tx?: Sql) {
  if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
    throw new Error("Verified Creator or Studio owner access required");
  }
  if (!canMutateTitle(actor, title, "title.update_own", "title.license")) {
    throw new Error("Only the verified title owner or authorized Studio organization can submit this title");
  }
  if (title.ownerAccountType === "studio") {
    if (!title.ownerOrganizationId || actor.accountType !== "studio" || actor.organizationId !== title.ownerOrganizationId) {
      throw new Error("Active Studio organization membership required");
    }
    const db = tx ?? await getSql();
    const membership = await db<{ active: boolean }>`
      select exists (
        select 1 from bridge_organization_memberships
        where organization_id = ${title.ownerOrganizationId}
          and user_id = ${actor.userId}
          and status = 'active'
      ) as active
    `;
    if (!membership[0]?.active) throw new Error("Active Studio organization membership required");
  } else if (title.ownerUserId !== actor.userId) {
    throw new Error("Only the verified title owner can submit this title");
  }
}

type OwnerSubmissionAssets = {
  masterVerified: boolean;
  verticalPosterVerified: boolean;
  horizontalArtworkVerified: boolean;
  thumbnailVerified: boolean;
};

async function readiness(sql: Sql, title: IntakeTitle): Promise<OwnerSubmissionAssets> {
  const rows = await sql<OwnerSubmissionAssets>`
    select
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id
          and a.kind = 'master'
          and a.s3_key = t.master_key
          and nullif(t.master_key, '') is not null
          and coalesce(a.byte_size, 0) > 0
          and a.storage_business_state = 'ACTIVE'
          and a.restore_state = 'READY'
      ) as "masterVerified",
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id
          and a.kind in ('poster', 'poster_vertical')
          and a.s3_key = t.poster_key
          and nullif(t.poster_key, '') is not null
          and coalesce(a.byte_size, 0) > 0
          and a.storage_business_state = 'ACTIVE'
          and a.restore_state = 'READY'
      ) as "verticalPosterVerified",
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id
          and a.kind = 'poster_horizontal'
          and coalesce(a.byte_size, 0) > 0
          and a.storage_business_state = 'ACTIVE'
          and a.restore_state = 'READY'
      ) as "horizontalArtworkVerified",
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id
          and a.kind = 'thumbnail'
          and coalesce(a.byte_size, 0) > 0
          and a.storage_business_state = 'ACTIVE'
          and a.restore_state = 'READY'
      ) as "thumbnailVerified"
    from bridge_titles t
    where t.id = ${title.id}
  `;
  return {
    masterVerified: Boolean(rows[0]?.masterVerified),
    verticalPosterVerified: Boolean(rows[0]?.verticalPosterVerified),
    horizontalArtworkVerified: Boolean(rows[0]?.horizontalArtworkVerified),
    thumbnailVerified: Boolean(rows[0]?.thumbnailVerified),
  };
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

async function dispatchOwnerSubmissionNotifications(sql: Sql, eventKeys?: string[]) {
  if (!bridgeEnv.ownerSubmissionEmailsEnabled()) {
    return { attempted: 0, sent: 0, failed: 0, available: true as const, deferred: true as const };
  }
  const outboxExists = await sql<{ available: boolean }>`
    select to_regclass('public.bridge_notification_outbox') is not null as available
  `;
  if (!outboxExists[0]?.available) {
    return { attempted: 0, sent: 0, failed: 0, available: false as const };
  }
  const claimed = await sql<{
    id: string;
    event_key: string;
    recipient_email: string;
    subject: string;
    text_body: string;
    html_body: string | null;
    attempts: number;
  }>`
    with candidates as (
      select id
      from bridge_notification_outbox
      where (
        (status in ('pending', 'failed') and next_attempt_at <= now())
        or (status = 'sending' and processing_started_at < now() - interval '10 minutes')
      )
        and event_key like 'bridge-owner-submission:%'
        and (${eventKeys == null} or event_key = any(${eventKeys ?? []}::text[]))
      order by created_at asc
      for update skip locked
      limit 50
    )
    update bridge_notification_outbox o
    set status = 'sending',
        attempts = attempts + 1,
        processing_started_at = now(),
        updated_at = now()
    from candidates c
    where o.id = c.id
    returning o.id::text, o.event_key, o.recipient_email, o.subject, o.text_body, o.html_body, o.attempts
  `;

  if (!claimed.length) return { attempted: 0, sent: 0, failed: 0, available: true as const };
  const { sendTransactionalEmail } = await import("./mail.server");
  let sent = 0;
  let failed = 0;
  for (const message of claimed) {
    try {
      const result = await sendTransactionalEmail({
        to: message.recipient_email,
        subject: message.subject,
        text: message.text_body,
        html: message.html_body ?? undefined,
        category: "bridge_owner_submission",
      });
      await sql`
        update bridge_notification_outbox
        set status = 'sent',
            sent_at = now(),
            provider_message_id = ${result.messageId ?? null},
            last_error = null,
            processing_started_at = null,
            updated_at = now()
        where id = ${message.id}::uuid
      `;
      sent += 1;
    } catch (error) {
      const detail = error instanceof Error ? error.message : "mail_delivery_failed";
      await sql`
        update bridge_notification_outbox
        set status = 'failed',
            last_error = ${detail.slice(0, 500)},
            next_attempt_at = now() + make_interval(mins => least(360, greatest(1, power(2, least(attempts, 8))::int))),
            processing_started_at = null,
            updated_at = now()
        where id = ${message.id}::uuid
      `;
      failed += 1;
      console.warn("[bridge-owner-submission] notification queued for retry", {
        eventKey: message.event_key,
        error: detail,
      });
    }
  }
  return { attempted: claimed.length, sent, failed, available: true as const };
}

// Notification delivery is secondary to the committed submission and queue read.
// A dispatcher/database failure must never make either authoritative operation
// appear to have failed after its transaction has committed.
async function dispatchOwnerSubmissionNotificationsSafely(sql: Sql, eventKeys?: string[]) {
  try {
    return await dispatchOwnerSubmissionNotifications(sql, eventKeys);
  } catch (error) {
    console.warn("[bridge-owner-submission] notification dispatch deferred", {
      errorType: error instanceof Error ? error.name : "unknown_error",
    });
    return { attempted: 0, sent: 0, failed: 0, available: false as const, deferred: true as const };
  }
}

export const getOwnerSubmissionReadiness = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Title not found");
    await assertOwnerOrActiveStudio(actor, title);
    const assets = await readiness(await getSql(), title);
    const evaluated = evaluateOwnerAdminSubmissionReadiness({
      titleStatus: title.status,
      masterKey: title.masterKey,
      posterKey: title.posterKey,
      masterAssetVerified: assets.masterVerified,
      verticalPosterVerified: assets.verticalPosterVerified,
      horizontalArtworkVerified: assets.horizontalArtworkVerified,
      thumbnailVerified: assets.thumbnailVerified,
      // assertOwnerOrActiveStudio has already verified the active Studio membership.
      activeStudioMembership: true,
    });
    return {
      titleStatus: title.status,
      ...assets,
      canSubmit: evaluated.eligible,
      blockers: [
        ...(title.status !== "PREPARING" ? ["Title must remain PREPARING"] : []),
        ...(!evaluated.masterReady ? ["Canonical verified master is missing or not independently verified"] : []),
        ...(!evaluated.verticalPosterReady ? ["Canonical vertical poster is missing or not independently verified"] : []),
        ...(!evaluated.horizontalArtworkReady ? ["Horizontal artwork is missing or not independently verified"] : []),
        ...(!evaluated.thumbnailReady ? ["Thumbnail is missing or not independently verified"] : []),
      ],
    };
  });

export const submitTitleToBridgeAdmin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const submittedStatus = "SUBMITTED";
    const notificationEventKeys: string[] = [];

    await sql.transaction(async (tx) => {
      const lockedRows = await tx<{
        id: string;
        slug: string;
        name: string;
        owner_user_id: string;
        owner_account_type: string;
        owner_organization_id: string | null;
        status: string;
        name_ml: string | null;
        master_key: string | null;
        poster_key: string | null;
      }>`
        select id, slug, name, owner_user_id, owner_account_type, owner_organization_id,
          status, name_ml, master_key, poster_key
        from bridge_titles where id = ${data.titleId} for update
      `;
      const row = lockedRows[0];
      if (!row) throw new Error("Title not found");
      const title = await loadTitle(row.id);
      if (!title) throw new Error("Title not found");
      await assertOwnerOrActiveStudio(actor, title, tx);
      if (row.status !== "PREPARING") throw new Error("Owner submission is available only while the title remains PREPARING");

      const assetState = await readiness(tx, title);
      const evaluated = evaluateOwnerAdminSubmissionReadiness({
        titleStatus: row.status,
        masterKey: row.master_key,
        posterKey: row.poster_key,
        masterAssetVerified: assetState.masterVerified,
        verticalPosterVerified: assetState.verticalPosterVerified,
        horizontalArtworkVerified: assetState.horizontalArtworkVerified,
        thumbnailVerified: assetState.thumbnailVerified,
        activeStudioMembership: true,
      });
      if (!evaluated.eligible) {
        throw new Error("BLOCKED: " + [
          !evaluated.masterReady ? "canonical verified master" : null,
          !evaluated.verticalPosterReady ? "canonical vertical poster" : null,
          !evaluated.horizontalArtworkReady ? "horizontal artwork" : null,
          !evaluated.thumbnailReady ? "thumbnail" : null,
        ].filter(Boolean).join(", ") + " must be storage-verified before submission");
      }

      const existing = await tx<{ id: string; submission_status: string }>`
        select id, submission_status from bridge_title_owner_submissions
        where title_id = ${row.id} for update
      `;
      const current = existing[0]?.submission_status;
      if (!canResubmitOwnerAdminSubmission(current)) {
        throw new Error("This title already has an active or completed Admin submission");
      }
      const action = current === "NEEDS_CORRECTION" ? "RESUBMITTED" : "SUBMITTED";
      const saved = await tx<{ id: string }>`
        insert into bridge_title_owner_submissions
          (id, title_id, owner_user_id, owner_organization_id, details, submission_status,
           submitted_at, submitted_by, updated_by, updated_at)
        values (
          md5(random()::text || clock_timestamp()::text), ${row.id}, ${row.owner_user_id},
          ${row.owner_organization_id}, '{}'::jsonb, 'SUBMITTED', now(), ${actor.userId},
          ${actor.userId}, now()
        )
        on conflict (title_id) do update set
          submission_status = 'SUBMITTED',
          submitted_at = now(),
          submitted_by = excluded.submitted_by,
          updated_by = excluded.updated_by,
          updated_at = now()
        where bridge_title_owner_submissions.submission_status in ('DRAFT', 'NEEDS_CORRECTION')
        returning id
      `;
      if (!saved[0]) throw new Error("Duplicate submission blocked; refresh the title workspace");

      await tx`
        insert into bridge_owner_submission_events
          (title_id, submission_kind, action, from_status, to_status, actor_user_id)
        values (${row.id}, 'finished_film', ${action}, ${current ?? "DRAFT"}, 'SUBMITTED', ${actor.userId})
      `;

      const ownerProfiles = await tx<{ email: string | null; display_name: string | null }>`
        select email, display_name from bridge_profiles
        where user_id = ${row.owner_user_id} and email_verified = true
        limit 1
      `;
      const superAdmins = await tx<{ email: string }>`
        select distinct email from bridge_profiles
        where internal_role = 'super_admin'
          and email_verified = true
          and nullif(trim(email), '') is not null
      `;
      const ownerEmail = ownerProfiles[0]?.email?.trim() || null;
      const outboxState = await tx<{ available: boolean }>`
        select to_regclass('public.bridge_notification_outbox') is not null as available
      `;
      const outboxAvailable = Boolean(outboxState[0]?.available);
      const notificationNonce = randomBytes(12).toString("hex");
      const titleName = row.name;
      const ownerName = ownerProfiles[0]?.display_name?.trim() || actor.displayName || "Creator / Studio";
      const safeTitle = escapeHtml(titleName);
      const safeOwner = escapeHtml(ownerName);
      let notificationQueueFailure: string | null = null;

      // Submission, event and audit are authoritative. Isolate optional outbox
      // inserts behind a savepoint so a schema/constraint failure cannot abort
      // the valid submission transaction.
      if (outboxAvailable && (ownerEmail || superAdmins.length > 0)) {
        await tx`savepoint bridge_owner_submission_notifications`;
        try {
        const { formatBrandedEmailHtml } = await import("./mail.server");
        if (ownerEmail) {
          const creatorSubject = `Crayons Bridge submission received: ${titleName}`;
          const creatorText = `We received your title submission for ${titleName}. Its status is SUBMITTED and is awaiting Super Admin intake review. This acknowledgement is not QC, Rights, Legal, Licensing or Marketplace approval. Open your Bridge workspace: https://www.crayonspictures.in/creator`;
          const creatorHtml = formatBrandedEmailHtml(
            escapeHtml(creatorSubject),
            `<p>We received your title submission for <strong>${safeTitle}</strong>.</p><p>Its status is <strong>SUBMITTED</strong> and it is awaiting Super Admin intake review. This acknowledgement is not QC, Rights, Legal, Licensing or Marketplace approval.</p>`,
            { label: "Open Crayons Bridge", url: "https://www.crayonspictures.in/creator" },
          );
          const creatorEventKey = `bridge-owner-submission:${saved[0].id}:${notificationNonce}:creator`;
          notificationEventKeys.push(creatorEventKey);
          await tx`
            insert into bridge_notification_outbox (event_key, recipient_email, subject, text_body, html_body)
            values (${creatorEventKey}, ${ownerEmail}, ${creatorSubject}, ${creatorText}, ${creatorHtml})
            on conflict (event_key) do nothing
          `;
        }
        for (const admin of superAdmins) {
          const adminSubject = `New Bridge submission: ${titleName}`;
          const adminText = `A new title package was submitted by ${ownerName}: ${titleName}. Review it in the Super Admin CMS: https://www.crayonspictures.in/cms?tab=submissions. Intake acceptance is separate from QC, Rights, Legal, Licensing and Marketplace authorization.`;
          const adminHtml = formatBrandedEmailHtml(
            escapeHtml(adminSubject),
            `<p><strong>${safeTitle}</strong> was submitted by <strong>${safeOwner}</strong>.</p><p>Review the package in the Super Admin New Submissions queue. Intake acceptance does not approve QC, Rights, Legal, Licensing or Marketplace publication.</p>`,
            { label: "Open New Submissions", url: "https://www.crayonspictures.in/cms?tab=submissions" },
          );
          const adminEventKey = `bridge-owner-submission:${saved[0].id}:${notificationNonce}:admin:${admin.email.toLowerCase()}`;
          notificationEventKeys.push(adminEventKey);
          await tx`
            insert into bridge_notification_outbox (event_key, recipient_email, subject, text_body, html_body)
            values (${adminEventKey}, ${admin.email}, ${adminSubject}, ${adminText}, ${adminHtml})
            on conflict (event_key) do nothing
          `;
        }
          await tx`release savepoint bridge_owner_submission_notifications`;
        } catch (error) {
          await tx`rollback to savepoint bridge_owner_submission_notifications`;
          await tx`release savepoint bridge_owner_submission_notifications`;
          notificationEventKeys.length = 0;
          notificationQueueFailure = error instanceof Error ? error.message.slice(0, 300) : "notification_outbox_insert_failed";
        }
      }

      await writeAudit({
        actorUserId: actor.userId,
        action: "title.owner_submission_submitted_to_bridge_admin",
        entityType: "bridge_title",
        entityId: row.id,
        metadata: {
          titleStatus: row.status,
          submissionStatus: submittedStatus,
          masterVerified: true,
          verticalPosterVerified: true,
          horizontalArtworkVerified: true,
          thumbnailVerified: true,
          notificationOutboxAvailable: outboxAvailable,
          notificationQueueFailure,
          creatorNotificationQueued: !notificationQueueFailure && outboxAvailable && Boolean(ownerEmail),
          superAdminNotificationsQueued: notificationQueueFailure || !outboxAvailable ? 0 : superAdmins.length,
          notificationSkippedReasons: [
            ...(!outboxAvailable ? ["notification_outbox_unavailable"] : []),
            ...(outboxAvailable && !ownerEmail ? ["verified_creator_email_unavailable"] : []),
            ...(outboxAvailable && superAdmins.length === 0 ? ["verified_super_admin_recipient_unavailable"] : []),
            ...(notificationQueueFailure ? ["notification_outbox_insert_failed"] : []),
          ],
        },
      }, tx);
    });

    // Dispatch only after the submission, event and outbox records have committed.
    // Delivery failure is recorded and retried when the Super Admin queue is opened.
    const notifications = await dispatchOwnerSubmissionNotificationsSafely(sql, notificationEventKeys);
    return {
      submitted: true as const,
      submissionStatus: submittedStatus,
      titleStatus: "PREPARING" as const,
      notifications,
    };
  });

export const listBridgeAdminOwnerSubmissionQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") {
      throw new Error("Super Admin access required");
    }
    const sql = await getSql();
    // This GET endpoint is read-only; notification delivery is never triggered by queue reads.
    const rows = await sql<{
      title_id: string;
      title_name: string;
      title_status: string;
      owner_user_id: string;
      owner_email: string | null;
      owner_display_name: string | null;
      owner_organization_id: string | null;
      owner_organization_name: string | null;
      submitted_at: string | Date | null;
      submission_status: string;
    }>`
      select s.title_id, t.name as title_name, t.status as title_status,
        s.owner_user_id, p.email as owner_email, p.display_name as owner_display_name,
        s.owner_organization_id, o.legal_name as owner_organization_name,
        s.submitted_at, s.submission_status
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id = s.title_id
      left join bridge_profiles p on p.user_id = s.owner_user_id
      left join bridge_organizations o on o.id = s.owner_organization_id
      where s.submission_status = 'SUBMITTED'
      order by s.submitted_at asc nulls last
      limit 200
    `;
    return { submissions: rows };
  });

export const decideBridgeOwnerSubmission = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    decision: z.enum(["ACCEPT", "REQUEST_CORRECTIONS"]),
    reason: z.string().max(2000).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") {
      throw new Error("Only Super Admin can decide owner submissions");
    }
    const reason = data.reason?.trim() ?? "";
    if (data.decision === "REQUEST_CORRECTIONS" && !reason) {
      throw new Error("A correction reason is required");
    }
    const sql = await getSql();
    const nextStatus = data.decision === "ACCEPT" ? "ACCEPTED_INTAKE" : "NEEDS_CORRECTION";

    await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string;
        title_id: string;
        submission_status: string;
      }>`
        select id, title_id, submission_status
        from bridge_title_owner_submissions
        where title_id = ${data.titleId}
        for update
      `;
      const submission = rows[0];
      if (!submission) throw new Error("Owner submission not found");
      if (submission.submission_status !== "SUBMITTED") {
        throw new Error("Only a pending SUBMITTED owner package can receive an Admin decision");
      }

      const updated = await tx<{ id: string }>`
        update bridge_title_owner_submissions
        set submission_status = ${nextStatus},
            updated_by = ${actor.userId},
            updated_at = now()
        where id = ${submission.id}
          and submission_status = 'SUBMITTED'
        returning id
      `;
      if (!updated[0]) throw new Error("Submission changed during review; refresh and retry");

      await tx`
        insert into bridge_owner_submission_events
          (title_id, submission_kind, action, from_status, to_status, actor_user_id, reason)
        values (
          ${submission.title_id},
          'finished_film',
          ${data.decision === "ACCEPT" ? "ACCEPTED_INTAKE" : "REQUEST_CHANGES"},
          'SUBMITTED',
          ${nextStatus},
          ${actor.userId},
          ${data.decision === "REQUEST_CORRECTIONS" ? reason : null}
        )
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: data.decision === "ACCEPT"
          ? "title.owner_submission_accepted_by_admin"
          : "title.owner_submission_corrections_requested_by_admin",
        entityType: "bridge_title",
        entityId: submission.title_id,
        metadata: {
          submissionId: submission.id,
          fromStatus: "SUBMITTED",
          toStatus: nextStatus,
          reason: data.decision === "REQUEST_CORRECTIONS" ? reason : null,
          titleWorkflowAdvanced: false,
        },
      }, tx);
    });

    // Acceptance is intake acknowledgement only; it never advances QC, Rights,
    // Legal, Licensing, buyer authorization, or Loop publication.
    return { decided: true as const, submissionStatus: nextStatus };
  });

export const listMyOwnerSubmissionStatuses = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Creator or Studio account required");
    }
    const sql = await getSql();
    const rows = await sql<{
      title_id: string;
      title_name: string;
      submission_status: string;
      submitted_at: string | Date | null;
      updated_at: string | Date;
    }>`
      select s.title_id, t.name as title_name, s.submission_status,
        s.submitted_at, s.updated_at
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id = s.title_id
      where (
        (s.owner_user_id = ${actor.userId} and s.owner_organization_id is null)
        or (
          ${actor.accountType === "studio" && Boolean(actor.organizationId)}
          and s.owner_organization_id = ${actor.organizationId ?? null}
          and exists (
            select 1 from bridge_organization_memberships m
            where m.organization_id = s.owner_organization_id
              and m.user_id = ${actor.userId}
              and m.status = 'active'
          )
        )
      )
      order by s.updated_at desc
      limit 100
    `;
    return { submissions: rows };
  });
