import { createServerFn } from "@tanstack/react-start";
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
                   count(*) filter (where verification_status <> 'VERIFIED')::int as uncleared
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
          throw new Error("At least one PDF must complete security review before submission.");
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
