/**
 * Story / Concept submission – server functions (RPC).
 * Pattern matches titles.ts (not named *.server.ts).
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { addStoryConceptBusinessSeconds, storyConceptBusinessSecondsBetween, storyConceptPauseSeconds, storyConceptWorkingDayDeadline } from "./story-concept-sales";
import {
  STORY_CONCEPT_ENABLED,
  CURATION_TRANSITIONS,
  type CurationStatus,
  type StoryConceptSubmission,
} from "./story-concept";

type ConceptRow = {
  id: string;
  title_id: string;
  logline: string | null;
  synopsis: string | null;
  treatment_url: string | null;
  screenplay_url: string | null;
  genre: string[] | null;
  estimated_budget_range: string | null;
  target_platforms: string[] | null;
  curation_status: string;
  admin_notes: string | null;
  introduced_to_buyers_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  payment_status: string;
  payment_id: string | null;
  paid_at: string | Date | null;
  review_status: string;
  intake_completed_at: string | Date | null;
  sla_clock_started_at: string | Date | null;
  review_started_at: string | Date | null;
  review_started_by: string | null;
  review_due_at: string | Date | null;
  review_paused_at: string | Date | null;
  review_paused_seconds: number;
  review_completed_at: string | Date | null;
  outcome_code: string | null;
  outcome_text: string | null;
  outcome_recorded_at: string | Date | null;
};

function asIso(v: string | Date | null | undefined): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function asDate(v: string | Date): Date {
  return v instanceof Date ? v : new Date(v);
}

function mapConcept(r: ConceptRow, includeInternal = false): StoryConceptSubmission {
  return {
    id: r.id,
    title_id: r.title_id,
    logline: r.logline,
    synopsis: r.synopsis,
    treatment_url: r.treatment_url,
    screenplay_url: r.screenplay_url,
    genre: r.genre ?? [],
    estimated_budget_range: r.estimated_budget_range,
    target_platforms: r.target_platforms ?? [],
    curation_status: r.curation_status as CurationStatus,
    // Internal reviewer notes are returned only by staff-only handlers.
    admin_notes: includeInternal ? r.admin_notes : null,
    introduced_to_buyers_at: asIso(r.introduced_to_buyers_at),
    created_at: asIso(r.created_at) ?? "",
    updated_at: asIso(r.updated_at) ?? "",
    payment_status: r.payment_status as StoryConceptSubmission["payment_status"],
    payment_id: r.payment_id,
    paid_at: asIso(r.paid_at),
    review_status: r.review_status as StoryConceptSubmission["review_status"],
    intake_completed_at: asIso(r.intake_completed_at),
    sla_clock_started_at: asIso(r.sla_clock_started_at),
    review_started_at: asIso(r.review_started_at),
    review_started_by: includeInternal ? r.review_started_by : null,
    review_due_at: asIso(r.review_due_at),
    review_paused_at: includeInternal ? asIso(r.review_paused_at) : null,
    review_paused_seconds: includeInternal ? Number(r.review_paused_seconds ?? 0) : 0,
    review_completed_at: asIso(r.review_completed_at),
    outcome_code: r.outcome_code as StoryConceptSubmission["outcome_code"],
    outcome_text: r.outcome_text,
    outcome_recorded_at: asIso(r.outcome_recorded_at),
  };
}

function slugify(name: string, id: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "concept"}-${id.slice(0, 6)}`;
}

function migrationHint(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    /bridge_story_concept_submissions|submission_type|does not exist|undefined_column|undefined_table/i.test(
      msg,
    )
  ) {
    throw new Error(
      "Story/Concept tables are not installed yet. Apply migration 20261027_story_concept_submission.sql on Supabase, then retry.",
    );
  }
  throw err instanceof Error ? err : new Error(msg);
}

function requireCurationStaff(actor: { internalRole?: string | null }) {
  if (!actor.internalRole) throw new Error("Forbidden");
  // Align with rights/QC operators — not read-only viewers.
  assertPermission(actor as Parameters<typeof assertPermission>[0], "title.rights_review");
}

const createPayloadSchema = z.object({
  titleName: z.string().min(1).max(160),
  logline: z.string().min(10).max(500),
  synopsis: z.string().min(40).max(8000),
  genre: z.array(z.string().min(1).max(40)).max(12).default([]),
  estimatedBudgetRange: z.string().max(80).optional(),
  targetPlatforms: z.array(z.string().min(1).max(40)).max(12).default([]),
  treatmentUrl: z.string().url().max(500).optional().or(z.literal("")),
  screenplayUrl: z.string().url().max(500).optional().or(z.literal("")),
  language: z.string().min(2).max(40).default("Malayalam"),
});

export const createStoryConceptSubmission = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createPayloadSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    if (!STORY_CONCEPT_ENABLED) {
      throw new Error("Story / Concept submissions are not enabled yet.");
    }

    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, actor.internalRole ? "title.ingest_internal" : "title.create");

    const titleId = randomBytes(16).toString("hex");
    const slug = slugify(data.titleName, titleId);
    const sql = await getSql();

    try {
      await sql`
        insert into bridge_titles (
          id, slug, name, owner_user_id, owner_account_type, status,
          synopsis, language, content_type, owner_organization_id, submission_type
        ) values (
          ${titleId},
          ${slug},
          ${data.titleName},
          ${actor.userId},
          ${actor.accountType},
          ${"DRAFT"},
          ${data.synopsis},
          ${data.language},
          ${"OTHER"},
          ${actor.accountType === "studio" ? actor.organizationId ?? null : null},
          ${"story_concept"}
        )
      `;

      await sql`
        insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note)
        values (${titleId}, null, ${"DRAFT"}, ${actor.userId}, ${"story concept submission received"})
      `;

      const conceptRows = await sql<ConceptRow>`
        insert into bridge_story_concept_submissions (
          title_id, logline, synopsis, treatment_url, screenplay_url,
          genre, estimated_budget_range, target_platforms, curation_status, payment_status
        ) values (
          ${titleId},
          ${data.logline},
          ${data.synopsis},
          ${data.treatmentUrl || null},
          ${data.screenplayUrl || null},
          ${data.genre},
          ${data.estimatedBudgetRange ?? null},
          ${data.targetPlatforms},
          ${"PENDING"},
          ${"PENDING"}
        )
        returning *
      `;

      const concept = conceptRows[0];
      if (!concept) throw new Error("Story concept create failed");

      await writeAudit({
        actorUserId: actor.userId,
        action: "story_concept.create",
        entityType: "bridge_story_concept_submission",
        entityId: concept.id,
        metadata: { titleId },
      });

      return {
        titleId,
        concept: mapConcept(concept),
      };
    } catch (err) {
      migrationHint(err);
    }
  });

export const listMyStoryConcepts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();

    try {
      const rows = await sql<ConceptRow & { title_name: string; customer_updates: Array<{ eventType: string; customerMessage: string; createdAt: string }> | null }>`
        select c.*, t.name as title_name,
          coalesce((
            select json_agg(json_build_object(
              'eventType', e.event_type,
              'customerMessage', e.customer_message,
              'createdAt', e.created_at
            ) order by e.created_at, e.id)
            from bridge_story_concept_review_events e
            where e.submission_id = c.id and e.customer_message is not null
          ), '[]'::json) as customer_updates
        from bridge_story_concept_submissions c
        join bridge_titles t on t.id = c.title_id
        where t.submission_type = 'story_concept'
          and t.record_classification is distinct from 'TEST'
          and (
            (t.owner_user_id = ${actor.userId} and t.owner_account_type <> 'studio')
            or (
              t.owner_account_type = 'studio'
              and t.owner_organization_id = ${actor.organizationId ?? null}
              and exists (
                select 1
                from bridge_organization_memberships m
                where m.organization_id = t.owner_organization_id
                  and m.user_id = ${actor.userId}
                  and m.status = 'active'
              )
            )
          )
        order by c.created_at desc
        limit 100
      `;

      return {
        concepts: rows.map((r) => ({
          ...mapConcept(r),
          titleName: r.title_name,
          customerUpdates: r.customer_updates ?? [],
        })),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/bridge_story_concept_submissions|does not exist|undefined_table/i.test(msg)) {
        return { concepts: [] };
      }
      throw err;
    }
  });

export const listPendingStoryConcepts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCurationStaff(actor);

    const sql = await getSql();
    try {
      const rows = await sql<ConceptRow & { title_name: string; owner_user_id: string }>`
        select c.*, t.name as title_name, t.owner_user_id
        from bridge_story_concept_submissions c
        join bridge_titles t on t.id = c.title_id
        where c.payment_status = 'PAID'
          and c.review_status <> 'CLOSED'
        order by c.created_at asc
        limit 200
      `;

      return {
        concepts: rows.map((r) => ({
          ...mapConcept(r, true),
          titleName: r.title_name,
          ownerUserId: r.owner_user_id,
        })),
      };
    } catch (err) {
      migrationHint(err);
    }
  });

export const updateStoryConceptCuration = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.string().uuid(),
      status: z.enum(["PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED", "INTRODUCED_TO_BUYERS"]),
      adminNotes: z.string().max(2000).optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCurationStaff(actor);

    const sql = await getSql();
    try {
      const existing = await sql<ConceptRow>`
        select * from bridge_story_concept_submissions where id = ${data.id} limit 1
      `;
      const current = existing[0];
      if (!current) throw new Error("Not found");

      if (current.payment_status !== "PAID") {
        throw new Error("Verified payment is required before curation can begin.");
      }
      if (data.status !== "INTRODUCED_TO_BUYERS" ||
          current.review_status !== "CLOSED" ||
          current.outcome_code !== "SELECTED" ||
          current.curation_status !== "APPROVED") {
        throw new Error("Use the Story/Concept review lifecycle actions; legacy curation transitions are disabled.");
      }

      const from = current.curation_status as CurationStatus;
      const allowed = CURATION_TRANSITIONS[from] ?? [];
      if (!allowed.includes(data.status)) {
        throw new Error(`Invalid curation transition: ${from} → ${data.status}`);
      }

      if (data.status === "APPROVED" || data.status === "REJECTED") {
        if (from !== "UNDER_REVIEW") {
          throw new Error("A reviewer must explicitly start the review before recording an outcome.");
        }
      }

      const rows = await sql<ConceptRow>`
        update bridge_story_concept_submissions
        set
          curation_status = ${data.status},
          admin_notes = coalesce(${data.adminNotes ?? null}, admin_notes),
          updated_at = now(),
          introduced_to_buyers_at = case
            when ${data.status} = 'INTRODUCED_TO_BUYERS' then coalesce(introduced_to_buyers_at, now())
            else introduced_to_buyers_at
          end
        where id = ${data.id}
        returning *
      `;

      const concept = rows[0];
      if (!concept) throw new Error("Not found");

      await writeAudit({
        actorUserId: actor.userId,
        action: "story_concept.curation_update",
        entityType: "bridge_story_concept_submission",
        entityId: concept.id,
        metadata: { from, status: data.status },
      });

      return { concept: mapConcept(concept, true) };
    } catch (err) {
      migrationHint(err);
    }
  });


function requireStoryConceptStaff(actor: Parameters<typeof requireCurationStaff>[0]) {
  requireCurationStaff(actor);
}

async function queueStoryConceptCustomerMessage(
  sql: Awaited<ReturnType<typeof getSql>>,
  userId: string,
  eventKey: string,
  subject: string,
  textBody: string,
) {
  const profiles = await sql<{ email: string | null }>`
    select email from bridge_profiles where user_id = ${userId} limit 1
  `;
  const email = profiles[0]?.email?.trim();
  if (!email) return;
  await sql`
    insert into bridge_notification_outbox(event_key,recipient_email,subject,text_body,html_body)
    values (${eventKey},${email},${subject},${textBody},null)
    on conflict (event_key) do nothing
  `;
}

export const completeStoryConceptIntake = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), internalNote: z.string().max(2000).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireStoryConceptStaff(actor);
    const sql = await getSql();
    const holidayRows = await sql.query<{ holiday_date: string }>(
      "select to_char(holiday_date,'YYYY-MM-DD') as holiday_date from public.bridge_story_concept_holidays where active=true",
      [],
    );
    const holidayDates = holidayRows.map((row) => row.holiday_date);
    const dueAt = storyConceptWorkingDayDeadline(new Date(), 10, holidayDates);
    const rows = await sql<ConceptRow>`
      update bridge_story_concept_submissions
      set intake_completed_at = now(),
          intake_completed_by = ${actor.userId},
          sla_clock_started_at = now(),
          review_due_at = ${dueAt},
          owner_submission_status = 'ACCEPTED_INTAKE',
          updated_at = now()
      where id = ${data.id}
        and payment_status = 'PAID'
        and review_status = 'NOT_STARTED'
        and intake_completed_at is null
        and nullif(trim(logline), '') is not null
        and nullif(trim(synopsis), '') is not null
      returning *
    `;
    const concept = rows[0];
    if (!concept) throw new Error("Paid submission with complete story details is required; intake may already be complete.");
    await sql`
      insert into bridge_story_concept_review_events(submission_id,event_type,actor_user_id,internal_note,payload)
      values (${concept.id}, 'INTAKE_COMPLETED', ${actor.userId}, ${data.internalNote ?? null},
        ${JSON.stringify({ reviewDueAt: dueAt.toISOString(), slaWorkingDays: 10, timezone: "Asia/Kolkata" })}::jsonb)
    `;
    await writeAudit({ actorUserId: actor.userId, action: "story_concept.intake_completed", entityType: "bridge_story_concept_submission", entityId: concept.id, metadata: { reviewDueAt: dueAt.toISOString() } });
    return { concept: mapConcept(concept, true) };
  });

export const startStoryConceptReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), internalNote: z.string().max(2000).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireStoryConceptStaff(actor);
    const sql = await getSql();
    const rows = await sql<ConceptRow>`
      update bridge_story_concept_submissions
      set review_status = 'IN_REVIEW', review_started_at = now(), review_started_by = ${actor.userId}, updated_at = now()
      where id = ${data.id} and payment_status = 'PAID'
        and intake_completed_at is not null and review_status = 'NOT_STARTED' and refund_requested_at is null
      returning *
    `;
    const concept = rows[0];
    if (!concept) throw new Error("Verified payment, completed intake and NOT_STARTED review are required.");
    await sql`
      insert into bridge_story_concept_review_events(submission_id,event_type,actor_user_id,internal_note)
      values (${concept.id}, 'REVIEW_STARTED', ${actor.userId}, ${data.internalNote ?? null})
    `;
    await writeAudit({ actorUserId: actor.userId, action: "story_concept.review_started", entityType: "bridge_story_concept_submission", entityId: concept.id, metadata: { reviewStartedAt: asIso(concept.review_started_at) } });
    return { concept: mapConcept(concept, true) };
  });

export const requestStoryConceptInformation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), customerMessage: z.string().min(10).max(2000), internalNote: z.string().max(2000).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireStoryConceptStaff(actor);
    const sql = await getSql();
    const rows = await sql<ConceptRow>`
      update bridge_story_concept_submissions
      set review_status = 'NEEDS_INFO', review_paused_at = now(), updated_at = now()
      where id = ${data.id} and review_status = 'IN_REVIEW' and review_paused_at is null
      returning *
    `;
    const concept = rows[0];
    if (!concept) throw new Error("Only an active review can be paused for customer information.");
    await sql`
      insert into bridge_story_concept_review_events(submission_id,event_type,actor_user_id,customer_message,internal_note)
      values (${concept.id}, 'INFORMATION_REQUESTED', ${actor.userId}, ${data.customerMessage}, ${data.internalNote ?? null})
    `;
    await writeAudit({ actorUserId: actor.userId, action: "story_concept.information_requested", entityType: "bridge_story_concept_submission", entityId: concept.id, metadata: {} });
    await queueStoryConceptCustomerMessage(
      sql,
      (await sql<{ owner_user_id: string }>`select owner_user_id from bridge_titles where id = ${concept.title_id} limit 1`)[0]?.owner_user_id ?? "",
      `story-concept-info:${concept.id}:${asIso(concept.updated_at)}`,
      "Crayons Bridge needs additional information",
      data.customerMessage,
    );
    return { concept: mapConcept(concept, true) };
  });

export const resumeStoryConceptReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), internalNote: z.string().max(2000).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireStoryConceptStaff(actor);
    const sql = await getSql();
    const pauseRows = await sql.query<{ review_paused_at: string | Date; review_due_at: string | Date | null }>(
      "select review_paused_at,review_due_at from bridge_story_concept_submissions where id=$1 and review_status='NEEDS_INFO' and review_paused_at is not null",
      [data.id],
    );
    const paused = pauseRows[0];
    if (!paused?.review_due_at) throw new Error("Submission is not paused or has no SLA deadline.");
    const resumedAt = new Date();
    const holidayRows = await sql.query<{ holiday_date: string }>(
      "select to_char(holiday_date,'YYYY-MM-DD') as holiday_date from public.bridge_story_concept_holidays where active=true",
      [],
    );
    const holidayDates = holidayRows.map((row) => row.holiday_date);
    const pausedBusinessSeconds = storyConceptPauseSeconds(asDate(paused.review_paused_at), resumedAt, holidayDates);
    const adjustedDueAt = addStoryConceptBusinessSeconds(asDate(paused.review_due_at), pausedBusinessSeconds, holidayDates);
    const rows = await sql<ConceptRow>`
      update bridge_story_concept_submissions
      set review_status = 'IN_REVIEW',
          review_paused_seconds = review_paused_seconds + ${pausedBusinessSeconds},
          review_due_at = ${adjustedDueAt},
          review_paused_at = null, updated_at = now()
      where id = ${data.id} and review_status = 'NEEDS_INFO' and review_paused_at is not null
      returning *
    `;
    const concept = rows[0];
    if (!concept) throw new Error("Submission is not paused awaiting customer information.");
    await sql`
      insert into bridge_story_concept_review_events(submission_id,event_type,actor_user_id,internal_note,payload)
      values (${concept.id}, 'INFORMATION_RECEIVED', ${actor.userId}, ${data.internalNote ?? null},
        ${JSON.stringify({ totalPausedSeconds: Number(concept.review_paused_seconds) })}::jsonb)
    `;
    await writeAudit({ actorUserId: actor.userId, action: "story_concept.review_resumed", entityType: "bridge_story_concept_submission", entityId: concept.id, metadata: { totalPausedSeconds: Number(concept.review_paused_seconds) } });
    return { concept: mapConcept(concept, true) };
  });

export const recordStoryConceptOutcome = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    id: z.string().uuid(),
    outcome: z.enum(["SELECTED", "REVISION_REQUESTED", "NOT_SELECTED", "INCOMPLETE_OR_WITHDRAWN"]),
    customerOutcome: z.string().min(20).max(5000),
    internalNote: z.string().max(4000).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireStoryConceptStaff(actor);
    const legacyStatus = data.outcome === "SELECTED" ? "APPROVED" : data.outcome === "NOT_SELECTED" || data.outcome === "INCOMPLETE_OR_WITHDRAWN" ? "REJECTED" : "PENDING";
    const sql = await getSql();
    const rows = await sql<ConceptRow>`
      update bridge_story_concept_submissions
      set review_status = 'OUTCOME_RECORDED',
          outcome_code = ${data.outcome},
          outcome_text = ${data.customerOutcome},
          outcome_recorded_at = now(),
          outcome_recorded_by = ${actor.userId},
          review_completed_at = now(),
          curation_status = ${legacyStatus},
          reviewed_by = ${actor.userId},
          reviewed_at = now(),
          editorial_status = case when ${data.outcome} = 'SELECTED' then 'APPROVED'
            when ${data.outcome} = 'NOT_SELECTED' or ${data.outcome} = 'INCOMPLETE_OR_WITHDRAWN' then 'REJECTED'
            else 'NEEDS_INFO' end,
          editorial_reviewed_by = ${actor.userId},
          editorial_reviewed_at = now(),
          updated_at = now()
      where id = ${data.id} and review_status = 'IN_REVIEW' and payment_status = 'PAID'
      returning *
    `;
    const concept = rows[0];
    if (!concept) throw new Error("Only a paid, actively reviewed submission can receive a written outcome.");
    await sql`
      insert into bridge_story_concept_review_events(submission_id,event_type,actor_user_id,customer_message,internal_note,payload)
      values (${concept.id}, 'OUTCOME_RECORDED', ${actor.userId}, ${data.customerOutcome}, ${data.internalNote ?? null},
        ${JSON.stringify({ outcome: data.outcome })}::jsonb)
    `;
    await writeAudit({ actorUserId: actor.userId, action: "story_concept.outcome_recorded", entityType: "bridge_story_concept_submission", entityId: concept.id, metadata: { outcome: data.outcome } });
    const owner = await sql<{ owner_user_id: string }>`select t.owner_user_id from bridge_titles t where t.id = ${concept.title_id} limit 1`;
    await queueStoryConceptCustomerMessage(
      sql,
      owner[0]?.owner_user_id ?? "",
      `story-concept-outcome:${concept.id}`,
      "Crayons Bridge written curation outcome",
      data.customerOutcome,
    );
    return { concept: mapConcept(concept, true) };
  });

export const closeStoryConceptReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), internalNote: z.string().max(2000).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireStoryConceptStaff(actor);
    const sql = await getSql();
    const rows = await sql<ConceptRow>`
      update bridge_story_concept_submissions
      set review_status = 'CLOSED', updated_at = now()
      where id = ${data.id} and review_status = 'OUTCOME_RECORDED'
      returning *
    `;
    const concept = rows[0];
    if (!concept) throw new Error("A recorded outcome is required before closing a review.");
    await sql`
      insert into bridge_story_concept_review_events(submission_id,event_type,actor_user_id,internal_note)
      values (${concept.id}, 'CLOSED', ${actor.userId}, ${data.internalNote ?? null})
    `;
    await writeAudit({ actorUserId: actor.userId, action: "story_concept.review_closed", entityType: "bridge_story_concept_submission", entityId: concept.id, metadata: { outcome: concept.outcome_code } });
    return { concept: mapConcept(concept, true) };
  });

export const getStoryConceptSalesReport = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.read");
    const sql = await getSql();
    const rows = await sql.query<{
      enquiries: number; submissions_started: number; qualified_submissions: number;
      verified_paid_submissions: number; captured_paise: number; refunded_paise: number;
      service_revenue_paise: number; tax_collected_paise: number;
      refunded_service_fee_paise: number; refunded_tax_paise: number;
      in_review: number; overdue_reviews: number; pending_refunds: number; outcomes_recorded: number;
    }>(
      `select
        count(*)::int as enquiries,
        count(*) filter (where c.owner_submission_status <> 'DRAFT')::int as submissions_started,
        count(*) filter (where c.intake_completed_at is not null)::int as qualified_submissions,
        count(*) filter (where p.status in ('captured','refunded') and p.verified_at is not null)::int as verified_paid_submissions,
        coalesce(sum(p.amount_paise) filter (where p.status in ('captured','refunded') and p.verified_at is not null),0)::bigint as captured_paise,
        coalesce(sum(p.refunded_amount_paise) filter (where p.status in ('captured','refunded') and p.verified_at is not null),0)::bigint as refunded_paise,
        coalesce(sum(p.subtotal_paise) filter (where p.status in ('captured','refunded') and p.verified_at is not null),0)::bigint as service_revenue_paise,
        coalesce(sum(p.tax_paise) filter (where p.status in ('captured','refunded') and p.verified_at is not null),0)::bigint as tax_collected_paise,
        (select coalesce(sum(l.amount_paise),0)::bigint from bridge_financial_ledger l where l.service_code='STORY_CONCEPT_NETWORK_SUBMISSION' and l.entry_type='REFUND' and l.classification='BILLABLE' and l.created_at >= now() - interval '90 days') as refunded_service_fee_paise,
        (select coalesce(sum(l.amount_paise),0)::bigint from bridge_financial_ledger l where l.service_code='STORY_CONCEPT_NETWORK_SUBMISSION' and l.entry_type='REFUND' and l.classification='INTERNAL' and l.created_at >= now() - interval '90 days') as refunded_tax_paise,
        count(*) filter (where c.review_status in ('IN_REVIEW','NEEDS_INFO'))::int as in_review,
        count(*) filter (where c.review_status = 'IN_REVIEW' and c.review_due_at < now())::int as overdue_reviews,
        (select count(*)::int from bridge_story_concept_refunds r where r.status in ('REQUESTED','PROCESSING') and r.created_at >= now() - interval '90 days') as pending_refunds,
        count(*) filter (where c.outcome_recorded_at is not null)::int as outcomes_recorded
      from bridge_story_concept_submissions c
      join bridge_titles t on t.id=c.title_id and t.record_classification is distinct from 'TEST'
      left join lateral (
        select p1.* from bridge_payments p1
        where p1.title_id=t.id and p1.purpose='story_concept_submission'
        order by p1.created_at desc limit 1
      ) p on true
      where c.created_at >= now() - interval '90 days'`,
      [],
    );
    const report = rows[0];
    const holidayRows = await sql.query<{ holiday_date: string }>(
      "select to_char(holiday_date,'YYYY-MM-DD') as holiday_date from public.bridge_story_concept_holidays where active=true",
      [],
    );
    const holidayDates = holidayRows.map((row) => row.holiday_date);
    const turnaroundRows = await sql.query<{
      intake_completed_at: string | Date;
      outcome_recorded_at: string | Date;
      review_paused_seconds: number;
    }>(
      "select c.intake_completed_at,c.outcome_recorded_at,c.review_paused_seconds from public.bridge_story_concept_submissions c join public.bridge_titles t on t.id=c.title_id and t.record_classification is distinct from 'TEST' where c.created_at >= now() - interval '90 days' and c.intake_completed_at is not null and c.outcome_recorded_at is not null",
      [],
    );
    const averageTurnaroundHours = turnaroundRows.length
      ? turnaroundRows.reduce((sum, row) => Math.max(0, storyConceptBusinessSecondsBetween(
          asDate(row.intake_completed_at),
          asDate(row.outcome_recorded_at),
          holidayDates,
        ) - Number(row.review_paused_seconds ?? 0)) / 3600 + sum, 0) / turnaroundRows.length
      : null;
    return {
      windowDays: 90,
      enquiries: Number(report?.enquiries ?? 0),
      submissionsStarted: Number(report?.submissions_started ?? 0),
      qualifiedSubmissions: Number(report?.qualified_submissions ?? 0),
      verifiedPaidSubmissions: Number(report?.verified_paid_submissions ?? 0),
      capturedPaise: Number(report?.captured_paise ?? 0),
      refundedPaise: Number(report?.refunded_paise ?? 0),
      netCollectedPaise: Number(report?.captured_paise ?? 0) - Number(report?.refunded_paise ?? 0),
      serviceRevenuePaise: Number(report?.service_revenue_paise ?? 0),
      taxCollectedPaise: Number(report?.tax_collected_paise ?? 0),
      netServiceRevenuePaise: Number(report?.service_revenue_paise ?? 0) - Number(report?.refunded_service_fee_paise ?? 0),
      netTaxCollectedPaise: Number(report?.tax_collected_paise ?? 0) - Number(report?.refunded_tax_paise ?? 0),
      reviewsInProgress: Number(report?.in_review ?? 0),
      overdueReviews: Number(report?.overdue_reviews ?? 0),
      pendingRefunds: Number(report?.pending_refunds ?? 0),
      outcomesRecorded: Number(report?.outcomes_recorded ?? 0),
      averageTurnaroundHours,
    };
  });


export const setStoryConceptHoliday = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    holidayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    holidayName: z.string().min(2).max(120),
    active: z.boolean().default(true),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");
    const parsed = new Date(`${data.holidayDate}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== data.holidayDate) {
      throw new Error("Invalid holiday date.");
    }
    const sql = await getSql();
    const rows = await sql.query<{ holiday_date: string; holiday_name: string; active: boolean }>(
      "insert into public.bridge_story_concept_holidays(holiday_date,holiday_name,active,created_by) values($1::date,$2,$3,$4) on conflict(holiday_date) do update set holiday_name=excluded.holiday_name,active=excluded.active,updated_at=now() returning to_char(holiday_date,'YYYY-MM-DD') as holiday_date,holiday_name,active",
      [data.holidayDate, data.holidayName, data.active, actor.userId],
    );
    await writeAudit({
      actorUserId: actor.userId,
      action: "story_concept.holiday_configured",
      entityType: "bridge_story_concept_holiday",
      entityId: rows[0].holiday_date,
      metadata: { holidayName: rows[0].holiday_name, active: rows[0].active },
    });
    return rows[0];
  });
