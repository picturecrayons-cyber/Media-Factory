import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { isRestrictedStudioMember, isStudioManager, sharesStudioOrganization } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";
import {
  canTransitionOwnerSubmission,
  submissionReceiptReference,
  type OwnerSubmissionStatus,
} from "./submission-receipt";

/**
 * Owner-submission lifecycle on the existing
 * bridge_title_owner_submissions + bridge_owner_submission_events tables
 * (migrations 20261122083819 / 20261123015009). No new table/workflow:
 * this is intake detail state, separate from title QC/legal lifecycle.
 */

const detailsSchema = z.object({
  castCrew: z.string().max(4000).optional(),
  legalDocumentsNote: z.string().max(4000).optional(),
  sectionNote: z.string().max(4000).optional(),
});

async function requireOwnerTitle(contextUserId: string, titleId: string) {
  const actor = await requireVerifiedActor(contextUserId);
  if (actor.internalRole && actor.internalRole !== "super_admin") throw new Error("Forbidden");
  if (isRestrictedStudioMember(actor)) throw new Error("Forbidden");
  const title = await loadTitle(titleId);
  if (!title) throw new Error("Not found");
  const owns = title.ownerUserId === actor.userId || sharesStudioOrganization(actor, title) ||
    actor.internalRole === "super_admin";
  if (!owns) throw new Error("Not found");
  return { actor, title };
}

export const saveOwnerSubmissionDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), details: detailsSchema }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, title } = await requireOwnerTitle(context.userId, data.titleId);
    const sql = await getSql();
    const rows = await sql<{ submission_status: string }>`
      insert into bridge_title_owner_submissions
        (id, title_id, owner_user_id, owner_organization_id, details, submission_status, updated_by)
      values (${randomBytes(16).toString("hex")}, ${title.id}, ${title.ownerUserId},
        ${title.ownerOrganizationId ?? null}, ${JSON.stringify(data.details)}::jsonb, 'DRAFT', ${actor.userId})
      on conflict (title_id) do update
        set details = excluded.details, updated_by = excluded.updated_by, updated_at = now()
        where bridge_title_owner_submissions.submission_status in ('DRAFT', 'NEEDS_CORRECTION')
      returning submission_status`;
    if (!rows[0]) throw new Error("Submission is not in an editable draft state");
    return { titleId: title.id, status: rows[0].submission_status, receiptReference: submissionReceiptReference(title.id) };
  });

export const submitOwnerSubmission = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), confirm: z.literal(true) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, title } = await requireOwnerTitle(context.userId, data.titleId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const existing = await tx<{ submission_status: string }>`
        select submission_status from bridge_title_owner_submissions
        where title_id = ${title.id} limit 1 for update`;
      const from = (existing[0]?.submission_status ?? "DRAFT") as OwnerSubmissionStatus;
      if (!existing[0]) {
        await tx`insert into bridge_title_owner_submissions
          (id, title_id, owner_user_id, owner_organization_id, details, submission_status, updated_by)
          values (${randomBytes(16).toString("hex")}, ${title.id}, ${title.ownerUserId},
            ${title.ownerOrganizationId ?? null}, '{}'::jsonb, 'DRAFT', ${actor.userId})`;
      }
      if (!canTransitionOwnerSubmission(from, "SUBMITTED"))
        throw new Error(`Cannot submit from ${from}`);
      await tx`update bridge_title_owner_submissions
        set submission_status = 'SUBMITTED', submitted_at = now(), submitted_by = ${actor.userId},
            updated_by = ${actor.userId}, updated_at = now()
        where title_id = ${title.id}`;
      await tx`insert into bridge_owner_submission_events
        (title_id, submission_kind, action, from_status, to_status, actor_user_id)
        values (${title.id}, 'finished_film', ${from === "NEEDS_CORRECTION" ? "RESUBMITTED" : "SUBMITTED"},
          ${from}, 'SUBMITTED', ${actor.userId})`;
      await writeAudit({
        actorUserId: actor.userId, action: "owner_submission.submit",
        entityType: "bridge_title", entityId: title.id,
        metadata: { from, receiptReference: submissionReceiptReference(title.id) },
      }, tx);
      return { titleId: title.id, status: "SUBMITTED" as const, receiptReference: submissionReceiptReference(title.id) };
    });
  });

async function internalTransition(
  contextUserId: string,
  titleId: string,
  to: "NEEDS_CORRECTION" | "ACCEPTED_INTAKE",
  reason: string | null,
) {
  const actor = await requireVerifiedActor(contextUserId);
  // Solo-operator: Super Admin covers internal roles; Admin may also act.
  // Explicit confirmation is required by the validators below; audited here.
  if (actor.internalRole !== "super_admin" && actor.internalRole !== "admin")
    throw new Error("Forbidden");
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const existing = await tx<{ submission_status: string }>`
      select submission_status from bridge_title_owner_submissions
      where title_id = ${titleId} limit 1 for update`;
    const from = existing[0]?.submission_status;
    if (!from || !canTransitionOwnerSubmission(from, to))
      throw new Error(`Cannot move submission from ${from ?? "missing"} to ${to}`);
    await tx`update bridge_title_owner_submissions
      set submission_status = ${to}, updated_by = ${actor.userId}, updated_at = now()
      where title_id = ${titleId}`;
    await tx`insert into bridge_owner_submission_events
      (title_id, submission_kind, action, from_status, to_status, actor_user_id, reason)
      values (${titleId}, 'finished_film',
        ${to === "NEEDS_CORRECTION" ? "REQUEST_CHANGES" : "ACCEPTED_INTAKE"},
        ${from}, ${to}, ${actor.userId}, ${reason})`;
    await writeAudit({
      actorUserId: actor.userId,
      action: to === "NEEDS_CORRECTION" ? "owner_submission.request_correction" : "owner_submission.accept_intake",
      entityType: "bridge_title", entityId: titleId,
      metadata: { from, to, reason, actedAsRole: actor.internalRole },
    }, tx);
    return { titleId, status: to, receiptReference: submissionReceiptReference(titleId) };
  });
}

export const requestOwnerSubmissionCorrection = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), note: z.string().trim().min(8).max(2000), confirm: z.literal(true) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    return internalTransition(context.userId, data.titleId, "NEEDS_CORRECTION", data.note);
  });

export const acceptOwnerSubmissionIntake = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), confirm: z.literal(true) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    return internalTransition(context.userId, data.titleId, "ACCEPTED_INTAKE", null);
  });

export const listMyOwnerSubmissions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType))
      throw new Error("Forbidden");
    const sql = await getSql();
    const orgId = actor.accountType === "studio" && isStudioManager(actor) ? actor.organizationId : null;
    const rows = await sql<{
      title_id: string; name: string; title_status: string;
      submission_status: string; details: unknown;
      submitted_at: string | Date | null; updated_at: string | Date;
    }>`
      select s.title_id, t.name, t.status as title_status, s.submission_status,
        s.details, s.submitted_at, s.updated_at
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id = s.title_id
      where s.owner_user_id = ${actor.userId}
         or (${orgId}::uuid is not null and s.owner_organization_id = ${orgId}::uuid)
      order by s.updated_at desc limit 100`;
    return {
      submissions: rows.map((r) => ({
        titleId: r.title_id,
        name: r.name,
        titleStatus: r.title_status,
        status: r.submission_status,
        details: (typeof r.details === "string" ? JSON.parse(r.details) : r.details ?? {}) as Record<string, string>,
        submittedAt: r.submitted_at ? new Date(r.submitted_at).toISOString() : null,
        updatedAt: new Date(r.updated_at).toISOString(),
        receiptReference: submissionReceiptReference(r.title_id),
      })),
    };
  });
