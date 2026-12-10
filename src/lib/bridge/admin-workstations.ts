import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission, canAccessAdminWorkstations } from "./rbac";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { submitTitleForQc } from "./title-submission";
import type { TitleStatus } from "./types";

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

const acceptInput = z.object({
  titleId: z.string().min(1),
  note: z.string().trim().min(8).max(2000).default("Super Admin accepted the finished-film intake after checking its current master and artwork."),
});

export const acceptSubmissionForQc = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(acceptInput)
  .handler(async ({ context, data }) => {
    const actor = await actorFor(context.userId);
    assertPermission(actor, "title.advance_upload");
    const sql = await getSql();
    const rows = await sql<{ id: string; status: string; master_key: string | null; poster_key: string | null }>`select id,status,master_key,poster_key from bridge_titles where id=${data.titleId} limit 1`;
    const title = rows[0];
    if (!title) throw new Error("Title not found");
    return submitTitleForQc(sql, {
      id: title.id,
      status: title.status as TitleStatus,
      masterKey: title.master_key,
      posterKey: title.poster_key,
    }, actor.userId, data.note);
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
    const rows = await sql<{ id: string }>`select id from bridge_titles where id = ${data.titleId} limit 1`;
    if (!rows[0]) throw new Error("Title not found");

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
    await writeAudit({actorUserId:actor.userId,action:`buyer_gate.${data.gate.toLowerCase()}.${data.decision.toLowerCase()}`,entityType:"bridge_title",entityId:data.titleId,metadata:{gate:data.gate,decision:data.decision,notes:data.notes??null}});
    const result=await sql<{ok:boolean}>`select public.bridge_title_buyer_visibility(${data.titleId}) as ok`;
    return {ok:true,gate:data.gate,decision:data.decision,publishable:result[0]?.ok===true};
  });


/**
 * Narrow internal Reviewer Workspaces API.
 * It returns only the queue belonging to the caller's explicit Bridge staff role.
 * Buyer and public Loop identities are rejected even if they know this endpoint.
 */
export const listReviewerWorkspace = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await actorFor(context.userId);
    if (!actor.internalRole) throw new Error("Bridge internal account required");
    const sql = await getSql();

    if (actor.internalRole === "qc_reviewer") {
      assertPermission(actor, "title.qc_review");
      const titles = await sql`
        select t.id,t.name,t.status,t.language,t.year,t.runtime_minutes,t.updated_at,
          coalesce((select count(*)::int from bridge_assets a where a.title_id=t.id),0) as asset_count,
          q.id as qc_case_id,q.status as qc_status,q.automated_findings,q.reviewer_findings
        from bridge_titles t
        left join lateral (
          select id,status,automated_findings,reviewer_findings
          from bridge_qc_cases where title_id=t.id order by created_at desc limit 1
        ) q on true
        where t.status='QC_REVIEW'
          and exists (select 1 from bridge_title_legal_reviewer_assignments a where a.title_id=t.id and a.reviewer_user_id=${actor.userId} and a.reviewer_role='QC' and a.status='ACTIVE')
        order by t.updated_at asc limit 100
      `;
      return JSON.parse(JSON.stringify({ role: actor.internalRole, titles }, (_, value) => typeof value === "bigint" ? value.toString() : value));
    }

    if (actor.internalRole === "legal_reviewer") {
      assertPermission(actor, "title.rights_review");
      const titles = await sql`
        select t.id,t.name,t.status,t.language,t.year,t.updated_at,
          l.id as legal_case_id,l.status as legal_status,l.classification,l.evidence,l.restrictions,l.reviewed_at
        from bridge_titles t
        left join lateral (
          select id,status,classification,evidence,restrictions,reviewed_at
          from bridge_legal_cases where title_id=t.id order by created_at desc limit 1
        ) l on true
        where t.status='RIGHTS_REVIEW'
          and exists (select 1 from bridge_title_legal_reviewer_assignments a where a.title_id=t.id and a.reviewer_user_id=${actor.userId} and a.reviewer_role in ('LEGAL','RIGHTS') and a.status='ACTIVE')
        order by t.updated_at asc limit 100
      `;
      return JSON.parse(JSON.stringify({ role: actor.internalRole, titles }));
    }

    if (actor.internalRole === "licensing_manager") {
      assertPermission(actor, "title.commercial_review");
      const titles = await sql`
        select t.id,t.name,t.status,t.language,t.year,
          g.id as grant_id,g.grant_type,g.territories,g.languages,g.media,
          g.window_start,g.window_end,g.exclusivity,g.status as grant_status,
          (select coalesce(jsonb_agg(jsonb_build_object('commercialTerms',item->'commercialTerms','template',item->'template')),'[]'::jsonb) from jsonb_array_elements(coalesce(g.evidence,'[]'::jsonb)) item where item ? 'commercialTerms') as evidence
        from bridge_titles t
        left join lateral (
          select id,grant_type,territories,languages,media,window_start,window_end,exclusivity,status,evidence
          from bridge_rights_grants where title_id=t.id order by created_at desc limit 1
        ) g on true
        where t.status in ('LICENSING_READY','LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED')
        order by t.updated_at asc limit 100
      `;
      return JSON.parse(JSON.stringify({ role: actor.internalRole, titles }));
    }

    if (actor.internalRole === "finance") {
      assertPermission(actor, "finance.read");
      const [payments, settlements, snapshots] = await Promise.all([
        sql`
          select p.id,p.title_id,coalesce(t.name,'General / service payment') as title_name,
            p.purpose,p.provider,p.provider_order_id,p.provider_payment_id,
            p.amount_paise,p.currency,p.status,p.verified_at,p.created_at
          from bridge_payments p
          left join bridge_titles t on t.id=p.title_id
          order by p.created_at desc limit 200
        `,
        sql`
          select s.id,s.title_id,t.name as title_name,
            s.revenue_received_paise,s.creator_payable_paise,s.investor_payable_paise,
            s.bridge_share_paise,s.currency,s.status,
            jsonb_array_length(coalesce(s.evidence,'[]'::jsonb))::int as evidence_count,
            s.settled_at,s.created_at
          from bridge_title_settlements s
          join bridge_titles t on t.id=s.title_id
          order by s.created_at desc limit 200
        `,
        sql`
          select s.id,s.title_id,t.name as title_name,s.period_start,s.period_end,s.status,
            s.snapshot,s.created_at
          from bridge_tvod_reconciliation_snapshots s
          join bridge_titles t on t.id=s.title_id
          where t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
          order by s.created_at desc limit 100
        `,
      ]);
      return JSON.parse(JSON.stringify({ role: actor.internalRole, payments, settlements, snapshots }, (_, value) => typeof value === "bigint" ? value.toString() : value));
    }

    throw new Error("This internal role has no Reviewer Workspace");
  });
