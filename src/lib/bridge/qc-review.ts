import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, type Actor } from "./rbac";
import { hasVerifiedMasterAndArtwork } from "./asset-roles";

export const qcReviewInput = z.object({
  titleId: z.string().min(8).max(128),
  decision: z.enum(["PASS", "FAIL"]),
  checklist: z.array(z.object({
    checkId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/i),
    result: z.enum(["PASS", "FAIL", "NOT_APPLICABLE"]),
    note: z.string().trim().max(1000).optional(),
  }).strict()).min(1).max(40),
}).strict().superRefine((value, ctx) => {
  const failures = value.checklist.filter((item) => item.result === "FAIL");
  if (failures.length && value.decision !== "FAIL") {
    ctx.addIssue({ code: "custom", path: ["decision"], message: "A failed checklist item requires a FAIL decision." });
  }
  if (value.decision === "FAIL" && !failures.length) {
    ctx.addIssue({ code: "custom", path: ["checklist"], message: "A FAIL decision requires at least one failed checklist item." });
  }
  value.checklist.forEach((item, index) => {
    if (item.result === "FAIL" && !item.note) {
      ctx.addIssue({ code: "custom", path: ["checklist", index, "note"], message: "Explain each failed checklist item." });
    }
  });
});

export type QcReviewInput = z.infer<typeof qcReviewInput>;

export async function hasActiveQcTitleAssignment(db: Sql, userId: string, titleId: string): Promise<boolean> {
  const [assignment] = await db<{ id: string }>`select a.id
    from bridge_title_operational_assignments a
    join bridge_titles t on t.id = a.title_id and t.status = 'QC_REVIEW'
    where a.title_id=${titleId}
      and a.assignee_user_id=${userId}
      and upper(trim(a.assignment_role))='QC_REVIEWER'
      and upper(trim(a.status))='ACTIVE'
      and a.revoked_at is null
    limit 1 for update of a`;
  return Boolean(assignment);
}

export async function recordAssignedQcReview(tx: Sql, actor: Actor, input: QcReviewInput) {
  const data = qcReviewInput.parse(input);
  assertPermission(actor, "title.qc_review");

  // The assignment is checked server-side and locked in the same transaction
  // as the QC result. Client-supplied title ownership or role claims are ignored.
  if (!(await hasActiveQcTitleAssignment(tx, actor.userId, data.titleId))) {
    throw new Error("QC title assignment required");
  }

  const [title] = await tx<{
    status: string;
    master_key: string | null;
    poster_key: string | null;
  }>`select status,master_key,poster_key
    from bridge_titles where id=${data.titleId} for update`;
  if (!title) throw new Error("Not found");
  if (title.status !== "QC_REVIEW") throw new Error("Title is not awaiting QC");

  const assets = await tx<{ id: string; kind: string; s3_key: string }>`
    select id,kind,s3_key from bridge_assets
    where title_id=${data.titleId} and byte_size>0`;
  if (data.decision === "PASS" &&
      !hasVerifiedMasterAndArtwork(assets, title.master_key, title.poster_key)) {
    throw new Error("Verified current master and artwork are required");
  }

  const qcStatus = data.decision === "PASS" ? "PASSED" : "ACTION_REQUIRED";
  const nextTitleStatus = data.decision === "PASS" ? "RIGHTS_REVIEW" : "PREPARING";
  const findings = data.checklist.map((item) => ({
    checkId: item.checkId,
    result: item.result,
    note: item.note ?? "",
    masterKey: title.master_key,
    posterKey: title.poster_key,
  }));
  await tx`insert into bridge_qc_cases
    (title_id,status,reviewer_findings,reviewed_by,reviewed_at)
    values (${data.titleId},${qcStatus},${JSON.stringify(findings)}::jsonb,${actor.userId},now())`;
  const [updated] = await tx<{ id: string }>`update bridge_titles
    set status=${nextTitleStatus},updated_at=now()
    where id=${data.titleId} and status='QC_REVIEW'
    returning id`;
  if (!updated) throw new Error("Title changed; refresh before retrying");
  const eventNote = data.decision === "PASS"
    ? "QC passed"
    : data.checklist.filter((item) => item.result === "FAIL").map((item) => item.note).join("; ").slice(0, 2000);
  await tx`insert into bridge_title_events(title_id,from_status,to_status,actor_user_id,note)
    values (${data.titleId},'QC_REVIEW',${nextTitleStatus},${actor.userId},${eventNote})`;
  await tx`insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    values (${actor.userId},'workflow.qc.submit','bridge_title',${data.titleId},
      ${JSON.stringify({ decision: data.decision, checklistCount: data.checklist.length, titleStatus: nextTitleStatus })})`;

  // PASS routes the title to the separate rights-review stage; it does not
  // approve rights or publish. FAIL returns it to preparation for correction.
  return { status: nextTitleStatus, qcStatus };
}

export const submitAssignedQcReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(qcReviewInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => recordAssignedQcReview(tx, actor, data));
  });
