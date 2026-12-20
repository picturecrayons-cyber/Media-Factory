import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission, canAccessAdminWorkstations } from "./rbac";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { auditActorMetadata, auditTitleMetadata, grantCoversTitleLanguage, requireDecisionReason } from "./audit-reconciliation";
import { assertNotDevUser } from "./guards";
import { missingBuyerGateEvidence, type BuyerGateEvidence } from "./buyer-release-gates.ts";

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
    const [titles, assets, assetVersions, qc, legal, rights, packages, publications, audit, gateCertifications] = await Promise.all([
      sql`select t.id, t.name, t.owner_user_id, t.owner_account_type, t.status, t.language, to_jsonb(t)->>'submission_type' as submission_type, t.updated_at,
        (select q.status from bridge_qc_cases q where q.title_id = t.id order by q.created_at desc limit 1) = 'PASSED' as qc_passed,
        (select l.status from bridge_legal_cases l where l.title_id = t.id order by l.created_at desc limit 1) = 'APPROVED' as legal_approved,
        exists(select 1 from bridge_rights_grants g where g.title_id = t.id and g.status = 'VALID'
          and g.window_start is not null and g.window_start <= now()
          and g.window_end is not null and g.window_end > now()) as valid_grant,
        (exists(select 1 from bridge_assets a where a.title_id = t.id and a.kind = 'master' and coalesce(a.byte_size,0) > 0
            and (a.s3_key = t.master_key or (starts_with(t.master_key, a.s3_key || '.verified/') and right(t.master_key, length(a.id) + 1) = '/' || a.id)))
         and exists(select 1 from bridge_assets a where a.title_id = t.id and a.kind in ('poster','poster_vertical') and coalesce(a.byte_size,0) > 0
            and (a.s3_key = t.poster_key or (starts_with(t.poster_key, a.s3_key || '.verified/') and right(t.poster_key, length(a.id) + 1) = '/' || a.id)))) as verified_assets,
        exists(select 1 from bridge_destination_packages p where p.title_id = t.id
          and p.readiness_state in ('READY','AUTHORIZED','DELIVERED')) as package_ready
        from bridge_titles t order by t.updated_at desc limit 200`,
      sql`select id, title_id, kind, s3_key, content_type, byte_size, created_at from bridge_assets order by created_at desc limit 300`,
      sql`select id, title_id, asset_group, asset_type, version, language, codec, s3_key, processing_state, created_at from bridge_asset_versions order by created_at desc limit 300`,
      sql`select id, title_id, asset_version_id, status, automated_findings, reviewer_findings, reviewed_by, reviewed_at, created_at from bridge_qc_cases order by created_at desc limit 200`,
      sql`select id, title_id, status, classification, evidence, restrictions, reviewed_by, reviewed_at, created_at from bridge_legal_cases order by created_at desc limit 200`,
      sql`select id, title_id, grant_type, territories, languages, media, window_start, window_end, exclusivity, status, created_by, created_at from bridge_rights_grants order by created_at desc limit 200`,
      sql`select id, title_id, destination, package_version, rights_grant_id, qc_case_id, legal_case_id, readiness_state, authorized_by, authorized_at, created_at, commercial_model, distributor_exclusivity, revenue_share_percent from bridge_destination_packages order by created_at desc limit 200`,
      sql`select id, bridge_title_id, loop_title_id, authorization_status, territories, languages, exploitation_models, window_start, window_end, approved_by, approved_at, revoked_at, updated_at from bridge_loop_publications order by updated_at desc limit 200`,
      sql`select a.id, a.actor_user_id, a.action, a.entity_type, a.entity_id, a.metadata, a.created_at,
             bp.display_name as actor_name, bp.email as actor_email, bp.internal_role as actor_role,
             t.name as title_name, t.language as title_language, t.status as title_status
           from bridge_audit_logs a
           left join bridge_profiles bp on bp.user_id = a.actor_user_id
           left join bridge_titles t on a.entity_type = 'bridge_title' and t.id = a.entity_id
           order by a.created_at desc limit 200`,
      sql`select title_id, ott_preparation_status, packaging_status, curation_status, delivery_status, updated_by, updated_at from bridge_title_gate_certifications`,
    ]);
    return JSON.parse(JSON.stringify({ titles, assets, assetVersions, qc, legal, rights, packages, publications, audit, gateCertifications }, (_, value) => typeof value === "bigint" ? value.toString() : value));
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
    const rows = await sql<{ id: string; status: string; name: string; language: string }>`select id, status, name, language from bridge_titles where id = ${data.titleId} limit 1`;
    const title = rows[0];
    if (!title) throw new Error("Title not found");
    let next: string | null = null;
    let action = "admin.review";
    let evidenceRefs: string[] = [];
    if (data.decision === "ACCEPT") {
      assertPermission(actor, "title.advance_upload");
      if (title.status !== "PREPARING") throw new Error("Submission is not awaiting acceptance");
      next = "QC_REVIEW"; action = "submission.accept";
    } else if (data.decision === "PASS") {
      assertPermission(actor, "title.qc_review");
      if (title.status !== "QC_REVIEW") throw new Error("Title is not in QC review");
      next = "RIGHTS_REVIEW"; action = "qc.pass";
    } else if (data.decision === "FAIL") {
      assertPermission(actor, "title.qc_review");
      if (title.status !== "QC_REVIEW") throw new Error("Title is not in QC review");
      await sql`insert into bridge_qc_cases (title_id, status, reviewer_findings, reviewed_by, reviewed_at) values (${title.id}, 'FAILED', ${JSON.stringify(data.notes ? [{ note: data.notes }] : [])}::jsonb, ${actor.userId}, now())`;
      await writeAudit({ actorUserId: actor.userId, action: "qc.fail", entityType: "bridge_title", entityId: title.id, metadata: { ...auditActorMetadata(actor), ...auditTitleMetadata(title), reason: data.notes ?? null, notes: data.notes ?? null } });
      return { ok: true, status: "QC_REVIEW" };
    } else if (data.decision === "APPROVE") {
      assertPermission(actor, "title.rights_review");
      if (title.status !== "RIGHTS_REVIEW") throw new Error("Title is not in rights review");
      requireDecisionReason(data.notes, "approve rights");
      // Fail closed: licensing-ready requires a VALID grant for this exact
      // title covering its own language (a Malayalam grant never clears a
      // Telugu film). Legal approval in the title Business desk creates it.
      const grants = await sql<{ id: string; languages: unknown; status: string }>`select id, languages, status from bridge_rights_grants where title_id = ${title.id} and status = 'VALID' order by created_at desc`;
      const covering = grants.find((g) => grantCoversTitleLanguage(g.languages, title.language));
      if (!covering) throw new Error(`No VALID rights grant covering ${title.language} for ${title.name} — complete legal approval with verified chain-of-title evidence in the title Business desk first.`);
      evidenceRefs = [`rights_grant:${covering.id}`];
      next = "LICENSING_READY"; action = "rights.approve";
    } else {
      assertPermission(actor, "title.rights_review");
      if (title.status !== "RIGHTS_REVIEW") throw new Error("Title is not in rights review");
      requireDecisionReason(data.notes, "reject rights");
      await sql`insert into bridge_legal_cases (title_id, status, evidence, reviewed_by, reviewed_at) values (${title.id}, 'REJECTED', ${JSON.stringify(data.notes ? [{ note: data.notes }] : [])}::jsonb, ${actor.userId}, now())`;
      await writeAudit({ actorUserId: actor.userId, action: "rights.reject", entityType: "bridge_title", entityId: title.id, metadata: { ...auditActorMetadata(actor), ...auditTitleMetadata(title), reason: data.notes ?? null, notes: data.notes ?? null, evidence_refs: evidenceRefs } });
      return { ok: true, status: "RIGHTS_REVIEW" };
    }
    await sql`update bridge_titles set status = ${next}, updated_at = now() where id = ${title.id}`;
    await sql`insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note) values (${title.id}, ${title.status}, ${next}, ${actor.userId}, ${data.notes ?? null})`;
    if (data.decision === "PASS") await sql`insert into bridge_qc_cases (title_id, status, reviewer_findings, reviewed_by, reviewed_at) values (${title.id}, 'PASSED', ${JSON.stringify(data.notes ? [{ note: data.notes }] : [])}::jsonb, ${actor.userId}, now())`;
    if (data.decision === "APPROVE") await sql`insert into bridge_legal_cases (title_id, status, evidence, reviewed_by, reviewed_at) values (${title.id}, 'APPROVED', ${JSON.stringify(data.notes ? [{ note: data.notes }] : [])}::jsonb, ${actor.userId}, now())`;
    await writeAudit({ actorUserId: actor.userId, action, entityType: "bridge_title", entityId: title.id, metadata: { ...auditActorMetadata(actor), ...auditTitleMetadata(title), from: title.status, to: next, reason: data.notes ?? null, notes: data.notes ?? null, evidence_refs: evidenceRefs } });
    return { ok: true, status: next };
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
    const rows = await sql<any>`select t.id, t.name, t.language, t.status, to_jsonb(t)->>'submission_type' as submission_type,
        (select q.status from bridge_qc_cases q where q.title_id = t.id order by q.created_at desc limit 1) = 'PASSED' as qc_passed,
        (select l.status from bridge_legal_cases l where l.title_id = t.id order by l.created_at desc limit 1) = 'APPROVED' as legal_approved,
        exists(select 1 from bridge_rights_grants g where g.title_id = t.id and g.status = 'VALID'
          and g.window_start is not null and g.window_start <= now()
          and g.window_end is not null and g.window_end > now()) as valid_grant,
        (exists(select 1 from bridge_assets a where a.title_id = t.id and a.kind = 'master' and coalesce(a.byte_size,0) > 0
            and (a.s3_key = t.master_key or (starts_with(t.master_key, a.s3_key || '.verified/') and right(t.master_key, length(a.id) + 1) = '/' || a.id)))
         and exists(select 1 from bridge_assets a where a.title_id = t.id and a.kind in ('poster','poster_vertical') and coalesce(a.byte_size,0) > 0
            and (a.s3_key = t.poster_key or (starts_with(t.poster_key, a.s3_key || '.verified/') and right(t.poster_key, length(a.id) + 1) = '/' || a.id)))) as verified_assets,
        exists(select 1 from bridge_destination_packages p where p.title_id = t.id
          and p.readiness_state in ('READY','AUTHORIZED','DELIVERED')) as package_ready,
        (select g.ott_preparation_status from bridge_title_gate_certifications g where g.title_id = t.id) as ott_status,
        (select g.packaging_status from bridge_title_gate_certifications g where g.title_id = t.id) as packaging_status,
        (select g.curation_status from bridge_title_gate_certifications g where g.title_id = t.id) as curation_status,
        (select g.delivery_status from bridge_title_gate_certifications g where g.title_id = t.id) as delivery_status
      from bridge_titles t where t.id = ${data.titleId} limit 1`;
    if (!rows[0]) throw new Error("Title not found");
    const gateTitle = rows[0];
    if (data.decision === "PASS") {
      requireDecisionReason(data.notes, `certify the ${data.gate} buyer gate`);
      // Fail-closed: PASS needs canonical evidence for this exact title.
      // HOLD / FAIL / REVOKE always allowed (backwards is safe).
      const evidence: BuyerGateEvidence = {
        qcPassed: gateTitle.qc_passed === true,
        legalApproved: gateTitle.legal_approved === true,
        validGrant: gateTitle.valid_grant === true,
        verifiedMasterAndArtwork: gateTitle.verified_assets === true,
        destinationPackageReady: gateTitle.package_ready === true,
        certified: {
          OTT: gateTitle.ott_status ?? null,
          PACKAGING: gateTitle.packaging_status ?? null,
          CURATION: gateTitle.curation_status ?? null,
          DELIVERY: gateTitle.delivery_status ?? null,
        },
      };
      const missing = missingBuyerGateEvidence(
        { name: gateTitle.name, status: gateTitle.status, submissionType: gateTitle.submission_type },
        data.gate,
        evidence,
      );
      if (missing.length) {
        throw new Error(`BUYER_GATE_BLOCKED: ${data.gate} cannot be certified — missing ${missing.join(", ")}`);
      }
    }

    const value = data.decision === "PASS"
      ? ({OTT:"READY",PACKAGING:"COMPLETE",CURATION:"APPROVED",DELIVERY:"READY"} as const)[data.gate]
      : data.decision === "REVOKE" && data.gate === "DELIVERY" ? "REVOKED"
      : "HOLD";

    await sql`
      insert into bridge_title_gate_certifications (title_id, ott_preparation_status, packaging_status, curation_status, delivery_status, updated_by, evidence, updated_at)
      values (${data.titleId}, 'HOLD', 'HOLD', 'HOLD', 'HOLD', ${actor.userId}, ${JSON.stringify({[data.gate]:{decision:data.decision,notes:data.notes??null,actor:actor.userId,at:new Date().toISOString()}})}::jsonb, now())
      on conflict (title_id) do nothing
    `;
    const gateEvidence = JSON.stringify({
      [data.gate]: {
        decision: data.decision,
        notes: data.notes ?? null,
        actor: actor.userId,
        at: new Date().toISOString(),
      },
    });
    if (data.gate === "OTT") {
      await sql`update bridge_title_gate_certifications
        set ott_preparation_status=${value}, updated_by=${actor.userId},
            evidence=evidence || ${gateEvidence}::jsonb, updated_at=now()
        where title_id=${data.titleId}`;
    } else if (data.gate === "PACKAGING") {
      await sql`update bridge_title_gate_certifications
        set packaging_status=${value}, updated_by=${actor.userId},
            evidence=evidence || ${gateEvidence}::jsonb, updated_at=now()
        where title_id=${data.titleId}`;
    } else if (data.gate === "CURATION") {
      await sql`update bridge_title_gate_certifications
        set curation_status=${value}, updated_by=${actor.userId},
            evidence=evidence || ${gateEvidence}::jsonb, updated_at=now()
        where title_id=${data.titleId}`;
    } else {
      await sql`update bridge_title_gate_certifications
        set delivery_status=${value}, updated_by=${actor.userId},
            evidence=evidence || ${gateEvidence}::jsonb, updated_at=now()
        where title_id=${data.titleId}`;
    }
    await writeAudit({actorUserId:actor.userId,action:`buyer_gate.${data.gate.toLowerCase()}.${data.decision.toLowerCase()}`,entityType:"bridge_title",entityId:data.titleId,metadata:{...auditActorMetadata(actor),...auditTitleMetadata(gateTitle),gate:data.gate,decision:data.decision,reason:data.notes??null,notes:data.notes??null,evidence_refs:[`gate_certification:${data.titleId}:${data.gate}`],evidence:JSON.parse(gateEvidence)}});
    const result=await sql<{ok:boolean}>`select public.bridge_title_buyer_visibility(${data.titleId}) as ok`;
    return {ok:true,gate:data.gate,decision:data.decision,publishable:result[0]?.ok===true};
  });
