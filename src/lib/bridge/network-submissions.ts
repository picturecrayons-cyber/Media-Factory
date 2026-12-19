import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

export const NETWORK_SUBMISSION_STATUSES = [
  "DRAFT", "PAYMENT_PENDING", "SUBMITTED", "UNDER_REVIEW",
  "ACTION_REQUIRED", "RESUBMITTED", "ACCEPTED_FOR_CONSIDERATION",
  "NOT_SELECTED", "WITHDRAWN",
] as const;
export type NetworkSubmissionStatus = (typeof NETWORK_SUBMISSION_STATUSES)[number];

const TRANSITIONS: Record<NetworkSubmissionStatus, readonly NetworkSubmissionStatus[]> = {
  DRAFT: ["PAYMENT_PENDING", "SUBMITTED", "WITHDRAWN"],
  PAYMENT_PENDING: ["SUBMITTED", "DRAFT", "WITHDRAWN"],
  SUBMITTED: ["UNDER_REVIEW", "ACTION_REQUIRED", "NOT_SELECTED", "WITHDRAWN"],
  UNDER_REVIEW: ["ACTION_REQUIRED", "ACCEPTED_FOR_CONSIDERATION", "NOT_SELECTED"],
  ACTION_REQUIRED: ["RESUBMITTED", "WITHDRAWN"],
  RESUBMITTED: ["UNDER_REVIEW", "ACTION_REQUIRED", "ACCEPTED_FOR_CONSIDERATION", "NOT_SELECTED"],
  ACCEPTED_FOR_CONSIDERATION: [],
  NOT_SELECTED: [],
  WITHDRAWN: [],
};

type SubmissionRow = {
  id: string;
  title_id: string;
  title_name: string;
  network_submission_status: NetworkSubmissionStatus;
  submission_reference: string | null;
  fee_amount_minor: number | null;
  fee_currency: string;
  payment_verified_at: string | Date | null;
  submitted_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  owner_user_id?: string;
};

function requireSuperAdmin(actor: { internalRole?: string | null }) {
  if (actor.internalRole !== "super_admin") throw new Error("Forbidden: Super Admin access required");
}

export const listMyNetworkSubmissions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Creator or Studio account required");
    const sql = await getSql();
    const rows = await sql<SubmissionRow>`
      select s.id, s.title_id, t.name as title_name, s.network_submission_status,
             s.submission_reference, s.fee_amount_minor, s.fee_currency,
             s.payment_verified_at, s.submitted_at, s.created_at, s.updated_at
      from bridge_story_concept_submissions s
      join bridge_titles t on t.id = s.title_id
      where t.owner_user_id = ${actor.userId}
         or (t.owner_account_type = 'studio'
             and t.owner_organization_id is not null
             and t.owner_organization_id = ${actor.organizationId ?? null})
      order by s.created_at desc
      limit 100
    `;
    return { submissions: rows };
  });

export const listNetworkCurationQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const rows = await sql<SubmissionRow>`
      select s.id, s.title_id, t.name as title_name, t.owner_user_id,
             s.network_submission_status, s.submission_reference,
             s.fee_amount_minor, s.fee_currency, s.payment_verified_at,
             s.submitted_at, s.created_at, s.updated_at
      from bridge_story_concept_submissions s
      join bridge_titles t on t.id = s.title_id
      where s.network_submission_status in ('SUBMITTED','UNDER_REVIEW','ACTION_REQUIRED','RESUBMITTED')
      order by coalesce(s.submitted_at, s.created_at) asc
      limit 200
    `;
    return { submissions: rows };
  });

export const updateNetworkSubmissionStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    submissionId: z.string().uuid(),
    status: z.enum(NETWORK_SUBMISSION_STATUSES),
    reason: z.string().max(2000).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    if (["ACTION_REQUIRED", "NOT_SELECTED"].includes(data.status) && !data.reason?.trim()) {
      throw new Error("A written reason is required for this decision");
    }
    const sql = await getSql();
    const updated = await sql.transaction(async (tx) => {
      const existing = await tx<{ id: string; title_id: string; network_submission_status: NetworkSubmissionStatus }>`
        select id, title_id, network_submission_status
        from bridge_story_concept_submissions
        where id = ${data.submissionId}
        for update
      `;
      const current = existing[0];
      if (!current) throw new Error("Submission not found");
      if (!TRANSITIONS[current.network_submission_status].includes(data.status)) {
        throw new Error("Invalid network submission status transition");
      }

      // Submission and resubmission stay blocked until the fee is certified,
      // a captured payment is recorded, and every attached document has passed
      // the separate security-review step. No client-side state can bypass this.
      if (data.status === "SUBMITTED" || data.status === "RESUBMITTED") {
        const [fee, payment, documents] = await Promise.all([
          tx<{ enabled: boolean; certified: boolean }>`
            select enabled, certified
            from bridge_network_submission_fee_config
            where code = 'STORY_CONCEPT_NETWORK_SUBMISSION'
            limit 1
          `,
          tx<{ payment_status: string }>`
            select payment_status
            from bridge_network_submission_payments
            where submission_id = ${data.submissionId}
            limit 1
          `,
          tx<{ total: number; uncleared: number }>`
            select count(*)::int as total,
                   count(*) filter (where verification_status <> 'VERIFIED' or malware_scan_status <> 'CLEAN')::int as uncleared
            from bridge_network_submission_documents
            where submission_id = ${data.submissionId}
          `,
        ]);
        if (!fee[0]?.enabled || !fee[0]?.certified) {
          throw new Error("Submission is disabled until Super Admin certifies and enables the fee.");
        }
        if (payment[0]?.payment_status !== "CAPTURED") {
          throw new Error("Submission requires a server-verified captured Razorpay payment.");
        }
        if (!documents[0] || documents[0].total < 1 || documents[0].uncleared > 0) {
          throw new Error("At least one PDF is required, and every attached PDF must pass malware scanning and Super Admin review before submission.");
        }
      }

      const rows = await tx<{ id: string; network_submission_status: NetworkSubmissionStatus }>`
        update bridge_story_concept_submissions
        set network_submission_status = ${data.status},
            admin_notes = coalesce(${data.reason ?? null}, admin_notes),
            submitted_at = case
              when ${data.status} in ('SUBMITTED','RESUBMITTED') then coalesce(submitted_at, now())
              else submitted_at
            end,
            updated_at = now()
        where id = ${data.submissionId}
        returning id, network_submission_status
      `;
      await tx`
        insert into bridge_network_submission_events
          (submission_id, actor_user_id, action, from_status, to_status, reason)
        values
          (${data.submissionId}, ${actor.userId}, 'STATUS_CHANGED',
           ${current.network_submission_status}, ${data.status}, ${data.reason ?? null})
      `;
      return { submission: rows[0], from: current.network_submission_status };
    });
    await writeAudit({
      actorUserId: actor.userId,
      action: "network_submission.status_changed",
      entityType: "bridge_story_concept_submission",
      entityId: data.submissionId,
      metadata: { from: updated.from, to: data.status, reason: data.reason ?? null },
    });
    return { submission: updated.submission };
  });


const revisionSchema = z.object({
  submissionId: z.string().uuid(),
  titleName: z.string().min(1).max(160),
  logline: z.string().min(10).max(500),
  synopsis: z.string().min(40).max(8000),
  language: z.string().min(2).max(40),
  genre: z.array(z.string().min(1).max(40)).max(12),
  targetPlatforms: z.array(z.string().min(1).max(40)).max(12),
  estimatedBudgetRange: z.string().max(80).optional(),
  treatmentUrl: z.string().url().max(500).optional().or(z.literal("")),
  screenplayUrl: z.string().url().max(500).optional().or(z.literal("")),
});

export const getMyNetworkSubmissionForRevision = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ submissionId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Creator or Studio account required");
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; language: string;
      logline: string | null; synopsis: string | null; genre: string[] | null;
      target_platforms: string[] | null; estimated_budget_range: string | null;
      treatment_url: string | null; screenplay_url: string | null;
      network_submission_status: NetworkSubmissionStatus; admin_notes: string | null;
    }>`
      select s.id, s.title_id, t.name as title_name, t.language,
             s.logline, s.synopsis, s.genre, s.target_platforms,
             s.estimated_budget_range, s.treatment_url, s.screenplay_url,
             s.network_submission_status, s.admin_notes
      from bridge_story_concept_submissions s
      join bridge_titles t on t.id = s.title_id
      where s.id = ${data.submissionId}
        and (t.owner_user_id = ${actor.userId}
          or (t.owner_account_type = 'studio'
            and t.owner_organization_id = ${actor.organizationId ?? null}))
      limit 1
    `;
    const submission = rows[0];
    if (!submission) throw new Error("Submission not found");
    if (submission.network_submission_status !== "ACTION_REQUIRED") {
      throw new Error("Only submissions marked Action required can be revised here");
    }
    return { submission };
  });

export const saveMyNetworkSubmissionRevision = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(revisionSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Creator or Studio account required");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; title_id: string; network_submission_status: NetworkSubmissionStatus;
        owner_user_id: string; owner_account_type: string; owner_organization_id: string | null;
      }>`
        select s.id, s.title_id, s.network_submission_status,
               t.owner_user_id, t.owner_account_type, t.owner_organization_id
        from bridge_story_concept_submissions s
        join bridge_titles t on t.id = s.title_id
        where s.id = ${data.submissionId}
        for update of s
      `;
      const current = rows[0];
      if (!current) throw new Error("Submission not found");
      const owns = current.owner_user_id === actor.userId ||
        (current.owner_account_type === "studio" && Boolean(actor.organizationId) &&
          current.owner_organization_id === actor.organizationId);
      if (!owns) throw new Error("Forbidden");
      if (current.network_submission_status !== "ACTION_REQUIRED") {
        throw new Error("This submission is not open for revision");
      }

      await tx`
        update bridge_titles
        set name = ${data.titleName},
            synopsis = ${data.synopsis},
            language = ${data.language},
            updated_at = now()
        where id = ${current.title_id}
      `;
      await tx`
        update bridge_story_concept_submissions
        set logline = ${data.logline},
            synopsis = ${data.synopsis},
            genre = ${data.genre},
            estimated_budget_range = ${data.estimatedBudgetRange ?? null},
            target_platforms = ${data.targetPlatforms},
            treatment_url = ${data.treatmentUrl || null},
            screenplay_url = ${data.screenplayUrl || null},
            updated_at = now()
        where id = ${data.submissionId}
      `;
      await tx`
        insert into bridge_network_submission_events
          (submission_id, actor_user_id, action, from_status, to_status, reason, metadata)
        values
          (${data.submissionId}, ${actor.userId}, 'OWNER_REVISION_SAVED',
           'ACTION_REQUIRED', 'ACTION_REQUIRED', null,
           jsonb_build_object('fieldsUpdated', true))
      `;
    });
    await writeAudit({
      actorUserId: actor.userId,
      action: "network_submission.owner_revision_saved",
      entityType: "bridge_story_concept_submission",
      entityId: data.submissionId,
      metadata: { status: "ACTION_REQUIRED" },
    });
    return { saved: true };
  });

export const resubmitMyNetworkSubmission = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ submissionId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Creator or Studio account required");
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; network_submission_status: NetworkSubmissionStatus;
        owner_user_id: string; owner_account_type: string; owner_organization_id: string | null;
        submission_reference: string | null; fee_amount_minor: number | null; fee_currency: string;
      }>`
        select s.id, s.network_submission_status, s.submission_reference,
               s.fee_amount_minor, s.fee_currency,
               t.owner_user_id, t.owner_account_type, t.owner_organization_id
        from bridge_story_concept_submissions s
        join bridge_titles t on t.id = s.title_id
        where s.id = ${data.submissionId}
        for update of s
      `;
      const current = rows[0];
      if (!current) throw new Error("Submission not found");
      const owns = current.owner_user_id === actor.userId ||
        (current.owner_account_type === "studio" && Boolean(actor.organizationId) &&
          current.owner_organization_id === actor.organizationId);
      if (!owns) throw new Error("Forbidden");
      if (current.network_submission_status !== "ACTION_REQUIRED") {
        throw new Error("Only submissions marked Action required can be resubmitted");
      }

      const payments = await tx<{
        payment_status: string; amount_minor: number; currency: string; provider_payment_id: string | null;
      }>`
        select payment_status, amount_minor, currency, provider_payment_id
        from bridge_network_submission_payments
        where submission_id = ${data.submissionId}
        for update
      `;
      const payment = payments[0];
      if (!payment || payment.payment_status !== "CAPTURED" || !payment.provider_payment_id ||
          Number(payment.amount_minor) !== Number(current.fee_amount_minor) ||
          payment.currency !== current.fee_currency) {
        throw new Error("A matching server-verified captured payment is required before resubmission");
      }

      const docs = await tx<{ total: number; uncleared: number }>`
        select count(*)::int as total,
               count(*) filter (where verification_status <> 'VERIFIED' or malware_scan_status <> 'CLEAN')::int as uncleared
        from bridge_network_submission_documents
        where submission_id = ${data.submissionId}
      `;
      if (!docs[0] || docs[0].total < 1 || docs[0].uncleared > 0) {
        throw new Error("All attached PDFs must pass automated malware scanning and Super Admin review before resubmission. Unscanned, infected, rejected or pending documents block resubmission.");
      }

      const reference = current.submission_reference ||
        `CBN-${new Date().getUTCFullYear()}-${randomBytes(4).toString("hex").toUpperCase()}`;
      const updated = await tx<{ id: string; submission_reference: string }>`
        update bridge_story_concept_submissions
        set network_submission_status = 'RESUBMITTED',
            submission_reference = ${reference},
            submitted_at = now(),
            updated_at = now()
        where id = ${data.submissionId}
          and network_submission_status = 'ACTION_REQUIRED'
        returning id, submission_reference
      `;
      if (!updated[0]) throw new Error("Resubmission state changed; refresh and retry");
      await tx`
        insert into bridge_network_submission_events
          (submission_id, actor_user_id, action, from_status, to_status, reason, metadata)
        values
          (${data.submissionId}, ${actor.userId}, 'OWNER_RESUBMITTED',
           'ACTION_REQUIRED', 'RESUBMITTED', null,
           jsonb_build_object('paymentVerified', true, 'documentsVerified', true))
      `;
      return updated[0];
    });
    await writeAudit({
      actorUserId: actor.userId,
      action: "network_submission.resubmitted",
      entityType: "bridge_story_concept_submission",
      entityId: data.submissionId,
      metadata: { submissionReference: result.submission_reference },
    });
    return { resubmitted: true, submissionReference: result.submission_reference };
  });
