import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission, canAccessAdminWorkstations } from "./rbac";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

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
    const sql = await getSql();

    const outcome = await sql.transaction(async (tx) => {
      // Serialize competing reviewer actions for the same title.
      const rows = await tx<{ id: string; name: string; status: string; owner_user_id: string }>`
        select id, name, status, owner_user_id
        from bridge_titles where id = ${data.titleId} for update
      `;
      const title = rows[0];
      if (!title) throw new Error("Title not found");

      let next: string | null = null;
      let action = "admin.review";
      let queueTable: "qc" | "legal" | null = null;
      let queueStatus: string | null = null;

      if (data.decision === "ACCEPT") {
        assertPermission(actor, "title.advance_upload");
        if (title.status !== "PREPARING") throw new Error("Submission is not awaiting acceptance");
        next = "QC_REVIEW"; action = "submission.accept";
      } else if (data.decision === "PASS") {
        assertPermission(actor, "title.qc_review");
        if (title.status !== "QC_REVIEW") throw new Error("Title is not in QC review");
        next = "RIGHTS_REVIEW"; action = "qc.pass"; queueTable = "qc"; queueStatus = "PASSED";
      } else if (data.decision === "FAIL") {
        assertPermission(actor, "title.qc_review");
        if (title.status !== "QC_REVIEW") throw new Error("Title is not in QC review");
        action = "qc.fail"; queueTable = "qc"; queueStatus = "FAILED";
      } else if (data.decision === "APPROVE") {
        assertPermission(actor, "title.rights_review");
        if (title.status !== "RIGHTS_REVIEW") throw new Error("Title is not in rights review");
        next = "LICENSING_READY"; action = "rights.approve"; queueTable = "legal"; queueStatus = "APPROVED";
      } else {
        assertPermission(actor, "title.rights_review");
        if (title.status !== "RIGHTS_REVIEW") throw new Error("Title is not in rights review");
        action = "rights.reject"; queueTable = "legal"; queueStatus = "REJECTED";
      }

      if (next) {
        const changed = await tx<{ id: string }>`
          update bridge_titles set status = ${next}, updated_at = now()
          where id = ${title.id} and status = ${title.status}
          returning id
        `;
        if (!changed[0]) throw new Error("Title status changed; refresh and retry");
        await tx`
          insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note)
          values (${title.id}, ${title.status}, ${next}, ${actor.userId}, ${data.notes ?? null})
        `;
      }

      const findings = JSON.stringify(data.notes ? [{ note: data.notes }] : []);
      if (queueTable === "qc") {
        await tx`
          insert into bridge_qc_cases (title_id, status, reviewer_findings, reviewed_by, reviewed_at)
          values (${title.id}, ${queueStatus}, ${findings}::jsonb, ${actor.userId}, now())
        `;
      } else if (queueTable === "legal") {
        await tx`
          insert into bridge_legal_cases (title_id, status, evidence, reviewed_by, reviewed_at)
          values (${title.id}, ${queueStatus}, ${findings}::jsonb, ${actor.userId}, now())
        `;
      }

      await writeAudit({
        actorUserId: actor.userId,
        action,
        entityType: "bridge_title",
        entityId: title.id,
        metadata: { from: title.status, to: next ?? title.status, decision: data.decision, notes: data.notes ?? null },
      }, tx);

      // Queue a deduplicated email in the same transaction; delivery remains async.
      const recipients = await tx<{ email: string }>`
        select email from bridge_profiles
        where user_id = ${title.owner_user_id} and email_verified = true and email is not null
        limit 1
      `;
      if (recipients[0]?.email) {
        const visibleStatus = next ?? title.status;
        await tx`
          insert into bridge_notification_outbox
            (event_key, recipient_email, subject, text_body)
          values (
            ${`title-review:${title.id}:${action}:${visibleStatus}`},
            ${recipients[0].email},
            ${`Crayons Bridge update: ${title.name}`},
            ${`Your title "${title.name}" has a workflow update. Current status: ${visibleStatus}. Please sign in to Bridge for details.`}
          )
          on conflict (event_key) do nothing
        `;
      }
      return { status: next ?? title.status, action };
    });

    return { ok: true, status: outcome.status, action: outcome.action };
  });

const gateInput = z.object({
  titleId: z.string().min(1),
  gate: z.enum(["OTT","PACKAGING","CURATION","DELIVERY"]),
  decision: z.enum(["PASS","HOLD","FAIL","REVOKE"]),
  notes: z.string().max(4000).optional(),
});

export const setBuyerPublicationGate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(gateInput)
  .handler(async ({ context, data }) => {
    const actor = await actorFor(context.userId);
    if (!actor.internalRole) throw new Error("Forbidden");
    assertPermission(actor, "title.approve");
    const sql = await getSql();

    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; name: string; owner_user_id: string }>`
        select id, name, owner_user_id from bridge_titles
        where id = ${data.titleId} for update
      `;
      const title = rows[0];
      if (!title) throw new Error("Title not found");

      const value = data.decision === "PASS"
        ? ({OTT:"READY",PACKAGING:"COMPLETE",CURATION:"APPROVED",DELIVERY:"READY"} as const)[data.gate]
        : data.decision === "REVOKE" && data.gate === "DELIVERY" ? "REVOKED"
        : "HOLD";
      const gateEvidence = JSON.stringify({
        [data.gate]: { decision: data.decision, notes: data.notes ?? null, actor: actor.userId, at: new Date().toISOString() },
      });

      await tx`
        insert into bridge_title_gate_certifications
          (title_id, ott_preparation_status, packaging_status, curation_status, delivery_status, updated_by, evidence, updated_at)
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

      const action = `buyer_gate.${data.gate.toLowerCase()}.${data.decision.toLowerCase()}`;
      await writeAudit({
        actorUserId: actor.userId,
        action,
        entityType: "bridge_title",
        entityId: data.titleId,
        metadata: { gate: data.gate, decision: data.decision, notes: data.notes ?? null },
      }, tx);

      const result = await tx<{ ok: boolean }>`select public.bridge_title_buyer_visibility(${data.titleId}) as ok`;
      const recipients = await tx<{ email: string }>`
        select email from bridge_profiles
        where user_id = ${title.owner_user_id} and email_verified = true and email is not null
        limit 1
      `;
      if (recipients[0]?.email) {
        await tx`
          insert into bridge_notification_outbox (event_key, recipient_email, subject, text_body)
          values (
            ${`buyer-gate:${data.titleId}:${data.gate}:${data.decision}:${value}`},
            ${recipients[0].email},
            ${`Crayons Bridge review update: ${title.name}`},
            ${`The ${data.gate} gate was marked ${data.decision}. Sign in to Bridge to review the current status.`}
          )
          on conflict (event_key) do nothing
        `;
      }
      return { publishable: result[0]?.ok === true, action };
    });

    return { ok: true, gate: data.gate, decision: data.decision, publishable: result.publishable };
  });
