import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import type { Sql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor, type BridgeActor } from "./session";
import { loadTitle } from "./titles";
import { canMutateTitle, canReadTitle } from "./rbac";
import { writeAudit } from "./audit";
import { canResubmitOwnerAdminSubmission, evaluateOwnerAdminSubmissionReadiness, isOwnerSubmissionReviewer } from "./owner-admin-submission-policy";
import { dispatchPendingBridgeEmails, notifyBridgeRoles, recordBridgeNotification } from "./notifications";

type IntakeTitle = NonNullable<Awaited<ReturnType<typeof loadTitle>>>;

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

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

async function readiness(sql: Awaited<ReturnType<typeof getSql>>, title: IntakeTitle) {
  const rows = await sql<{ master_ready: boolean; artwork_ready: boolean }>`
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
      ) as master_ready,
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id
          and a.kind in ('poster', 'poster_vertical')
          and a.s3_key = t.poster_key
          and nullif(t.poster_key, '') is not null
          and coalesce(a.byte_size, 0) > 0
          and a.storage_business_state = 'ACTIVE'
          and a.restore_state = 'READY'
      ) as artwork_ready
    from bridge_titles t
    where t.id = ${title.id}
  `;
  return {
    masterVerified: Boolean(rows[0]?.master_ready),
    artworkVerified: Boolean(rows[0]?.artwork_ready),
  };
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
    const statusReady = title.status === "PREPARING";
    const evaluated = evaluateOwnerAdminSubmissionReadiness({
      titleStatus: title.status,
      masterKey: title.masterKey,
      posterKey: title.posterKey,
      masterAssetVerified: assets.masterVerified,
      artworkAssetVerified: assets.artworkVerified,
      // assertOwnerOrActiveStudio has already verified the active Studio membership.
      activeStudioMembership: true,
    });
    return {
      titleStatus: title.status,
      ...assets,
      canSubmit: evaluated.eligible,
      blockers: [
        ...(!statusReady ? ["Title must remain PREPARING"] : []),
        ...(!evaluated.masterReady ? ["Canonical verified master is missing or not independently verified"] : []),
        ...(!evaluated.artworkReady ? ["Canonical verified poster artwork is missing or not independently verified"] : []),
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
      if (!assetState.masterVerified) throw new Error("BLOCKED: canonical verified master is not ready");
      if (!assetState.artworkVerified) throw new Error("BLOCKED: canonical verified poster artwork is not ready");

      const latest = await tx<{ submission_status: string | null; package_version: number | null }>`
        select
          coalesce((
            select e.to_status from bridge_owner_submission_events e
            where e.title_id = ${row.id}
            order by e.created_at desc, e.id desc limit 1
          ), (
            select s.submission_status from bridge_title_owner_submissions s
            where s.title_id = ${row.id}
            order by s.package_version desc limit 1
          )) as submission_status,
          (select max(s.package_version) from bridge_title_owner_submissions s
           where s.title_id = ${row.id}) as package_version
      `;
      const current = latest[0]?.submission_status ?? null;
      if (!canResubmitOwnerAdminSubmission(current)) {
        throw new Error("This title already has an active or completed Admin submission");
      }
      const packageVersion = Number(latest[0]?.package_version ?? 0) + 1;
      const action = current === "NEEDS_CORRECTION" ? "RESUBMITTED" : "SUBMITTED";

      const assets = await tx<{
        id: string; kind: string; byte_size: number | null;
        storage_business_state: string | null; restore_state: string | null;
      }>`
        select id,kind,byte_size,storage_business_state,restore_state
        from bridge_assets where title_id = ${row.id}
        order by created_at asc, id asc
      `;
      const evidence = await tx<{
        document_id: string; evidence_type: string; file_name: string;
        document_type: string; content_type: string; byte_size: number | null;
        status: string; created_at: string | Date;
      }>`
        select l.document_id,l.evidence_type,d.file_name,d.document_type,
          d.content_type,d.byte_size,d.status,l.created_at
        from bridge_title_document_links l
        join bridge_creator_documents d on d.id=l.document_id
        where l.title_id = ${row.id}
        order by l.created_at asc, l.document_id asc
      `;
      const packageSnapshot = {
        schemaVersion: 1,
        title: {
          id: row.id, slug: row.slug, name: row.name, nameMl: row.name_ml,
          status: row.status, masterKey: row.master_key, posterKey: row.poster_key,
          ownerUserId: row.owner_user_id, ownerAccountType: row.owner_account_type,
          ownerOrganizationId: row.owner_organization_id,
        },
        assets: assets.map((asset) => ({
          id: asset.id, kind: asset.kind, byteSize: asset.byte_size,
          storageState: asset.storage_business_state, restoreState: asset.restore_state,
        })),
        evidence: evidence.map((item) => ({
          documentId: item.document_id, evidenceType: item.evidence_type,
          fileName: item.file_name, documentType: item.document_type,
          contentType: item.content_type, byteSize: item.byte_size,
          status: item.status, linkedAt: item.created_at,
        })),
        submittedBy: actor.userId,
      };
      const saved = await tx<{ id: string }>`
        insert into bridge_title_owner_submissions
          (id, title_id, owner_user_id, owner_organization_id, details, package_version,
           package_snapshot, submission_status, submitted_at, submitted_by, updated_by, updated_at)
        values (
          md5(random()::text || clock_timestamp()::text), ${row.id}, ${row.owner_user_id},
          ${row.owner_organization_id}, '{}'::jsonb, ${packageVersion},
          ${JSON.stringify(packageSnapshot)}::jsonb, 'SUBMITTED', now(), ${actor.userId},
          ${actor.userId}, now()
        )
        returning id
      `;
      if (!saved[0]) throw new Error("Unable to create immutable submission package");

      await tx`
        insert into bridge_owner_submission_events
          (title_id, submission_id, package_version, submission_kind, action,
           from_status, to_status, actor_user_id)
        values (${row.id}, ${saved[0].id}, ${packageVersion}, 'finished_film',
          ${action}, ${current ?? "DRAFT"}, 'SUBMITTED', ${actor.userId})
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "title.owner_submission_submitted_to_bridge_admin",
        entityType: "bridge_title",
        entityId: row.id,
        metadata: { titleStatus: row.status, submissionStatus: submittedStatus, masterVerified: true, artworkVerified: true },
      }, tx);
    });

    // Admin intake is deliberately not a QC, rights, legal, licensing, or Loop publication transition.
    try {
      await notifyBridgeRoles(sql, ["super_admin"], {
        eventKey: `owner-submission:${data.titleId}:${Date.now()}`, category: "submission", title: "New owner submission",
        message: "A Creator or Studio owner package is waiting for Super Admin intake review.", targetPath: "/internal",
        sourceType: "bridge_owner_submission", sourceId: data.titleId, sendEmail: true,
      });
      await dispatchPendingBridgeEmails(sql, 5);
    } catch (error) {
      console.warn("[bridge-notifications] owner submission alert could not be queued", { titleId: data.titleId, error });
    }
    return { submitted: true as const, submissionStatus: submittedStatus, titleStatus: "PREPARING" as const };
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
      package_version: number;
    }>`
      select s.title_id, t.name as title_name, t.status as title_status,
        s.owner_user_id, p.email as owner_email, p.display_name as owner_display_name,
        s.owner_organization_id, o.legal_name as owner_organization_name,
        s.submitted_at, s.submission_status, s.package_version
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id = s.title_id
      left join bridge_profiles p on p.user_id = s.owner_user_id
      left join bridge_organizations o on o.id = s.owner_organization_id
      where s.package_version = (
        select max(latest.package_version) from bridge_title_owner_submissions latest
        where latest.title_id = s.title_id
      )
      and coalesce((
        select e.to_status from bridge_owner_submission_events e
        where e.submission_id = s.id
        order by e.created_at desc, e.id desc limit 1
      ), s.submission_status) = 'SUBMITTED'
      order by s.submitted_at asc nulls last
      limit 200
    `;
    return { submissions: rows };
  });


/** Legal Reviewer and Super Admin can inspect immutable package snapshots and per-version events. */
export const listOwnerSubmissionPackageHistory = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin" && actor.internalRole !== "legal_reviewer") {
      throw new Error("Legal Reviewer or Super Admin access required");
    }
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    const sql = await getSql();
    const packages = await sql<{
      id: string;
      package_version: number;
      package_snapshot: JsonValue;
      submitted_at: string | Date | null;
      submitted_by: string | null;
      package_status: string;
      events: JsonValue;
    }>`
      select s.id, s.package_version, s.package_snapshot, s.submitted_at, s.submitted_by,
        coalesce((
          select e.to_status from bridge_owner_submission_events e
          where e.submission_id = s.id
          order by e.created_at desc, e.id desc limit 1
        ), s.submission_status) as package_status,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'action', e.action, 'fromStatus', e.from_status, 'toStatus', e.to_status,
            'actorUserId', e.actor_user_id, 'reason', e.reason, 'createdAt', e.created_at
          ) order by e.created_at asc, e.id asc)
          from bridge_owner_submission_events e
          where e.submission_id = s.id
        ), '[]'::jsonb) as events
      from bridge_title_owner_submissions s
      where s.title_id = ${title.id}
      order by s.package_version desc
      limit 100
    `;
    return { titleId: title.id, packages };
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
        owner_user_id: string;
        owner_organization_id: string | null;
        submitted_by: string | null;
        submission_status: string;
        package_version: number;
      }>`
        select id, title_id, owner_user_id, owner_organization_id, submitted_by,
          submission_status, package_version
        from bridge_title_owner_submissions
        where title_id = ${data.titleId}
        order by package_version desc
        limit 1
        for update
      `;
      const submission = rows[0];
      if (!submission) throw new Error("Owner submission not found");
      const latestEvent = await tx<{ to_status: string }>`
        select to_status from bridge_owner_submission_events
        where submission_id = ${submission.id}
        order by created_at desc, id desc limit 1
      `;
      const currentStatus = latestEvent[0]?.to_status ?? submission.submission_status;
      if (currentStatus !== "SUBMITTED") {
        throw new Error("Only a pending SUBMITTED owner package can receive an Admin decision");
      }

      // No self-approval: block the original submitter, the title owner, and
      // every active member of the owning Studio organization.
      const membership = submission.owner_organization_id
        ? await tx<{ active: boolean }>`
            select exists (
              select 1
              from bridge_organization_memberships
              where organization_id = ${submission.owner_organization_id}
                and user_id = ${actor.userId}
                and status = 'active'
            ) as active
          `
        : [];
      if (isOwnerSubmissionReviewer({
        actorUserId: actor.userId,
        submittedBy: submission.submitted_by,
        ownerUserId: submission.owner_user_id,
        activeStudioMembership: Boolean(membership[0]?.active),
      })) {
        throw new Error("A Super Admin cannot decide an owner submission they submitted, own, or actively belong to");
      }

      await tx`
        insert into bridge_owner_submission_events
          (title_id, submission_id, package_version, submission_kind, action,
           from_status, to_status, actor_user_id, reason)
        values (
          ${submission.title_id}, ${submission.id}, ${submission.package_version},
          'finished_film',
          ${data.decision === "ACCEPT" ? "ACCEPTED_INTAKE" : "REQUEST_CHANGES"},
          'SUBMITTED', ${nextStatus}, ${actor.userId},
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

    // Notify only the verified owner profile; this decision remains an intake acknowledgement.
    try {
      const owners = await sql<{ owner_user_id: string; owner_organization_id: string | null; title_name: string }>`select s.owner_user_id,s.owner_organization_id,t.name as title_name
        from bridge_title_owner_submissions s join bridge_titles t on t.id=s.title_id
        where s.title_id=${data.titleId} order by s.package_version desc limit 1`;
      if (owners[0]) {
        await recordBridgeNotification(sql, {
          eventKey: `owner-submission-decision:${data.titleId}:${nextStatus}:${randomUUID()}`, recipientUserId: owners[0].owner_user_id,
          category: "submission", title: nextStatus === "ACCEPTED_INTAKE" ? "Owner submission received" : "Corrections requested",
          message: nextStatus === "ACCEPTED_INTAKE"
            ? `The owner package for ${owners[0].title_name} was accepted into the Admin intake workflow. This is not QC, rights, legal or publication approval.`
            : `Corrections are required for the owner package for ${owners[0].title_name}. Open the submission workspace to review the status.`,
          targetPath: owners[0].owner_organization_id ? "/studio" : "/creator", sourceType: "bridge_owner_submission",
          sourceId: data.titleId, sendEmail: true,
        });
        await dispatchPendingBridgeEmails(sql, 5);
      }
    } catch (error) {
      console.warn("[bridge-notifications] owner decision alert could not be queued", { titleId: data.titleId, error });
    }
    // Acceptance is intake acknowledgement only; it never advances QC, Rights, Legal,
    // Licensing, buyer authorization, or Loop publication.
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
      package_version: number;
    }>`
      select s.title_id, t.name as title_name,
        coalesce((
          select e.to_status from bridge_owner_submission_events e
          where e.submission_id = s.id
          order by e.created_at desc, e.id desc limit 1
        ), s.submission_status) as submission_status,
        s.submitted_at, s.updated_at, s.package_version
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
      order by s.title_id, s.package_version desc
      limit 300
    `;
    return { submissions: rows };
  });
