import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission, canAccessAdminWorkstations } from "./rbac";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { reviewWorkflow } from "./title-licensing";

async function actorFor(userId: string) {
  assertNotDevUser(userId);
  return requireVerifiedActor(userId);
}

export const listAdminWorkstations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await actorFor(context.userId);
    if (!canAccessAdminWorkstations(actor)) throw new Error("Forbidden");
    const sql = await getSql();
    const [titles, assets, assetVersions, qc, legal, rights, packages, publications, audit] = await Promise.all([
      sql`select id, name, owner_user_id, owner_account_type, status, language, updated_at from bridge_titles order by updated_at desc limit 200`,
      sql`select id, title_id, kind, s3_key, content_type, byte_size, created_at from bridge_assets order by created_at desc limit 300`,
      sql`select id, title_id, asset_group, asset_type, version, language, codec, s3_key, processing_state, created_at from bridge_asset_versions order by created_at desc limit 300`,
      sql`select id, title_id, asset_version_id, status, automated_findings, reviewer_findings, reviewed_by, reviewed_at, created_at from bridge_qc_cases order by created_at desc limit 200`,
      sql`select id, title_id, status, classification, evidence, restrictions, reviewed_by, reviewed_at, created_at from bridge_legal_cases order by created_at desc limit 200`,
      sql`select id, title_id, grant_type, territories, languages, media, window_start, window_end, exclusivity, status, created_by, created_at from bridge_rights_grants order by created_at desc limit 200`,
      sql`select id, title_id, destination, package_version, rights_grant_id, qc_case_id, legal_case_id, readiness_state, authorized_by, authorized_at, created_at, commercial_model, distributor_exclusivity, revenue_share_percent from bridge_destination_packages order by created_at desc limit 200`,
      sql`select id, bridge_title_id, loop_title_id, authorization_status, territories, languages, exploitation_models, window_start, window_end, approved_by, approved_at, revoked_at, updated_at from bridge_loop_publications order by updated_at desc limit 200`,
      sql`select id, actor_user_id, action, entity_type, entity_id, metadata, created_at from bridge_audit_logs order by created_at desc limit 200`,
    ]);
    return JSON.parse(JSON.stringify({ titles, assets, assetVersions, qc, legal, rights, packages, publications, audit }, (_, value) => typeof value === "bigint" ? value.toString() : value));
  });

const reviewInput = z.object({
  titleId: z.string().min(1),
  decision: z.enum(["ACCEPT", "PASS", "FAIL", "APPROVE", "REJECT"]),
  notes: z.string().max(4000).optional(),
});

export const reviewAdminTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reviewInput)
  .handler(async ({ context, data }) => {
    const actor = await actorFor(context.userId);
    if (!actor.internalRole) throw new Error("Forbidden");
    const db = await getSql();
    return db.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string }>`select id, status from bridge_titles where id = ${data.titleId} for update`;
      const title = rows[0];
      if (!title) throw new Error("Title not found");
      const note = data.notes?.trim() || "Decision recorded by authorized Bridge reviewer";

      if (data.decision === "ACCEPT") {
        assertPermission(actor, "title.advance_upload");
        if (title.status !== "PREPARING") throw new Error("Submission is not awaiting acceptance");
        await tx`update bridge_titles set status='QC_REVIEW', updated_at=now() where id=${title.id}`;
        await tx`insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note) values (${title.id}, ${title.status}, 'QC_REVIEW', ${actor.userId}, ${note})`;
        await writeAudit({ actorUserId: actor.userId, action: "submission.accept", entityType: "bridge_title", entityId: title.id, metadata: { from: title.status, to: "QC_REVIEW", notes: data.notes ?? null } }, tx);
        return { ok: true, status: "QC_REVIEW" };
      }

      if (data.decision === "PASS" || data.decision === "FAIL") {
        const result = await reviewWorkflow(tx, actor, {
          titleId: data.titleId,
          stage: "QC",
          decision: data.decision === "PASS" ? "APPROVE" : "REJECT",
          note,
        });
        return { ok: true, status: result.status };
      }

      const grants = await tx<{ id: string }>`select id from bridge_rights_grants where title_id=${data.titleId} and status='DRAFT' order by created_at desc limit 1 for update`;
      if (!grants[0]) {
        // A correction/rejection without a draft is still a legal workflow decision.
        assertPermission(actor, "title.rights_review");
        if (data.decision === "APPROVE") throw new Error("A draft rights grant is required before legal approval");
        if (title.status !== "RIGHTS_REVIEW") throw new Error("Title is not awaiting legal review");
        await tx`insert into bridge_legal_cases(title_id,status,evidence,reviewed_by,reviewed_at)
          values (${data.titleId},'ACTION_REQUIRED',${JSON.stringify([{ note, reason: "RIGHTS_DRAFT_MISSING" }])}::jsonb,${actor.userId},now())`;
        await tx`update bridge_titles set status='PREPARING',updated_at=now() where id=${data.titleId}`;
        await tx`insert into bridge_title_events(title_id,from_status,to_status,actor_user_id,note)
          values (${data.titleId},${title.status},'PREPARING',${actor.userId},${note})`;
        await writeAudit({ actorUserId: actor.userId, action: "workflow.legal.reject_missing_draft", entityType: "bridge_title", entityId: data.titleId, metadata: { reason: "RIGHTS_DRAFT_MISSING", notes: data.notes ?? null } }, tx);
        return { ok: true, status: "PREPARING" };
      }
      const result = await reviewWorkflow(tx, actor, {
        titleId: data.titleId,
        stage: "LEGAL",
        decision: data.decision === "APPROVE" ? "APPROVE" : "REJECT",
        note,
        grantId: grants[0].id,
      });
      return { ok: true, status: result.status };
    });
  });

const gateInput = z.object({
  titleId: z.string().min(1),
  gate: z.enum(["OTT","PACKAGING","CURATION","DELIVERY"]),
  decision: z.enum(["PASS","HOLD","FAIL","REVOKE"]),
  notes: z.string().max(4000).optional(),
}).superRefine((value, context) => {
  if (value.decision === "PASS" && (value.notes?.trim().length ?? 0) < 8) {
    context.addIssue({ code: "custom", path: ["notes"], message: "A meaningful evidence note (at least 8 characters) is required to pass a publication gate." });
  }
});

export const setBuyerPublicationGate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(gateInput)
  .handler(async ({ context, data }) => {
    const actor = await actorFor(context.userId);
    if (!actor.internalRole) throw new Error("Forbidden");
    assertPermission(actor, "business.manage");
    assertPermission(actor, "title.approve");
    const db = await getSql();
    return db.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string }>`select id, status from bridge_titles where id = ${data.titleId} for update`;
      if (!rows[0]) throw new Error("Title not found");

      if (data.decision === "PASS") {
        const [prerequisites] = await tx<{ qc: boolean; legal: boolean; rights: boolean }>`
          select
            exists(select 1 from bridge_qc_cases q where q.title_id=${data.titleId} and q.status='PASSED') as qc,
            exists(select 1 from bridge_legal_cases l where l.title_id=${data.titleId} and l.status='APPROVED') as legal,
            exists(
              select 1 from bridge_rights_grants g
              join bridge_title_licenses l on l.rights_grant_id=g.id and l.title_id=g.title_id
              where g.title_id=${data.titleId} and g.status='VALID'
                and l.status in ('APPROVED','AUTHORIZED') and l.owner_accepted_at is not null
                and l.effective_at <= now() and l.expires_at > now()
            ) as rights
        `;
        if (!prerequisites?.qc) throw new Error("QC PASSED evidence is required before a publication gate can pass");
        if (!prerequisites?.legal) throw new Error("APPROVED Legal evidence is required before a publication gate can pass");
        if (!prerequisites?.rights) throw new Error("A current owner-accepted, Bridge-approved rights licence is required before a publication gate can pass");
        if (data.gate === "DELIVERY") {
          const [delivery] = await tx<{ ready: boolean }>`
            select exists(
              select 1 from bridge_delivery_jobs
              where title_id=${data.titleId} and status='approved'
                and admin_sign_off=true and delivery_receipt_url is not null
            ) as ready
          `;
          if (!delivery?.ready) throw new Error("An approved delivery job with receipt and sign-off is required");
        }
      }

      const value = data.decision === "PASS"
        ? ({OTT:"READY",PACKAGING:"COMPLETE",CURATION:"APPROVED",DELIVERY:"READY"} as const)[data.gate]
        : data.decision === "REVOKE" && data.gate === "DELIVERY" ? "REVOKED"
        : "HOLD";
      const gateEvidence = JSON.stringify({
        [data.gate]: {
          decision: data.decision,
          notes: data.notes ?? null,
          actor: actor.userId,
          at: new Date().toISOString(),
        },
      });
      await tx`
        insert into bridge_title_gate_certifications (title_id, ott_preparation_status, packaging_status, curation_status, delivery_status, updated_by, evidence, updated_at)
        values (${data.titleId}, 'HOLD', 'HOLD', 'HOLD', 'HOLD', ${actor.userId}, ${gateEvidence}::jsonb, now())
        on conflict (title_id) do nothing
      `;
      if (data.gate === "OTT") {
        await tx`update bridge_title_gate_certifications set ott_preparation_status=${value}, updated_by=${actor.userId}, evidence=evidence || ${gateEvidence}::jsonb, updated_at=now() where title_id=${data.titleId}`;
      } else if (data.gate === "PACKAGING") {
        await tx`update bridge_title_gate_certifications set packaging_status=${value}, updated_by=${actor.userId}, evidence=evidence || ${gateEvidence}::jsonb, updated_at=now() where title_id=${data.titleId}`;
      } else if (data.gate === "CURATION") {
        await tx`update bridge_title_gate_certifications set curation_status=${value}, updated_by=${actor.userId}, evidence=evidence || ${gateEvidence}::jsonb, updated_at=now() where title_id=${data.titleId}`;
      } else {
        await tx`update bridge_title_gate_certifications set delivery_status=${value}, updated_by=${actor.userId}, evidence=evidence || ${gateEvidence}::jsonb, updated_at=now() where title_id=${data.titleId}`;
      }
      await writeAudit({
        actorUserId: actor.userId,
        action: `buyer_gate.${data.gate.toLowerCase()}.${data.decision.toLowerCase()}`,
        entityType: "bridge_title",
        entityId: data.titleId,
        metadata: { gate: data.gate, decision: data.decision, notes: data.notes ?? null },
      }, tx);
      const result = await tx<{ ok: boolean }>`select public.bridge_title_buyer_visibility(${data.titleId}) as ok`;
      return { ok: true, gate: data.gate, decision: data.decision, publishable: result[0]?.ok === true };
    });
  });
