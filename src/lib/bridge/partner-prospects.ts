import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { bridgeEnv, integrationStatus } from "./env";

const EVIDENCE_ITEMS = [
  "Legal business name, registration proof and GSTIN",
  "Company address and authorised signatory",
  "Current Delhi, Uttar Pradesh and East Punjab exhibitor references",
  "Recent theatrical distribution examples",
  "Sample distributor agreement and settlement terms",
  "Production house or rights-holder references",
  "Confirmation of theatrical-only versus additional rights acquisition",
] as const;

type EvidenceItem = {
  item: string;
  status: "PENDING" | "SUBMITTED" | "VERIFIED" | "REJECTED";
  evidenceId?: string;
  objectKey?: string;
  filename?: string;
  contentType?: string;
  byteSize?: number;
  uploadedBy?: string;
  uploadedAt?: string;
  verifiedBy?: string;
  verifiedAt?: string;
  reviewNote?: string;
};

function assertTestingPartnerEnvironment() {
  if (
    process.env.VERCEL_ENV !== "preview" ||
    process.env.BRIDGE_DATABASE_TARGET !== "staging" ||
    process.env.BRIDGE_PARTNER_PROSPECTS_TESTING_ENABLED !== "true"
  ) {
    throw new Error("Partner prospect operations are disabled outside the explicitly configured Testing Preview.");
  }
}

function assertTestingOciEvidenceStorage() {
  assertTestingPartnerEnvironment();
  if (
    process.env.BRIDGE_STORAGE_ENVIRONMENT !== "testing" ||
    !bridgeEnv.ociTestingScopeConfirmed() ||
    !integrationStatus().oci
  ) {
    throw new Error("Evidence storage is disabled until a dedicated Testing OCI identity and prefix restriction are verified.");
  }
}

async function partnerAdmin(userId: string, aal?: "aal1" | "aal2") {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId, aal);
  if (actor.internalRole !== "admin" && actor.internalRole !== "super_admin") {
    throw new Error("Verified Admin or Super Admin access required");
  }
  return actor;
}

function actorType(role: string | null | undefined): "ADMIN" | "SUPER_ADMIN" {
  return role === "super_admin" ? "SUPER_ADMIN" : "ADMIN";
}

export const listPartnerProspects = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertTestingPartnerEnvironment();
    await partnerAdmin(context.userId, context.aal);
    const sql = await getSql();
    const rows = await sql`
      select id, organization_name, partner_type, status, primary_contact_name,
        primary_contact_email, territory_codes, business_scope, source_type,
        source_received_on, source_subject, source_attachment_name,
        legal_identity_status, financial_capacity_status, exhibitor_network_status,
        licensing_buyer_status, evidence_checklist, internal_notes, created_by,
        updated_by, created_at, updated_at
      from public.bridge_partner_prospects
      order by created_at desc
      limit 100
    `;
    const events = await sql`
      select id, prospect_id, event_type, actor_id, actor_type, reason,
        before_state, after_state, created_at
      from public.bridge_partner_prospect_events
      order by created_at desc
      limit 300
    `;
    return JSON.parse(JSON.stringify({ prospects: rows, events, storageReady: process.env.BRIDGE_STORAGE_ENVIRONMENT === "testing" && bridgeEnv.ociTestingScopeConfirmed() && integrationStatus().oci }, (_, value) =>
      typeof value === "bigint" ? value.toString() : value
    ));
  });

export const requestPartnerEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    prospectId: z.string().uuid(),
    item: z.enum(EVIDENCE_ITEMS),
    filename: z.string().min(1).max(120),
    contentType: z.enum(["application/pdf", "image/jpeg", "image/png"]),
    byteSize: z.number().int().positive().max(25 * 1024 * 1024),
  }))
  .handler(async ({ context, data }) => {
    assertTestingOciEvidenceStorage();
    const actor = await partnerAdmin(context.userId, context.aal);
    const sql = await getSql();
    const found = await sql<{ id: string; status: string }>`
      select id, status from public.bridge_partner_prospects
      where id = ${data.prospectId}::uuid limit 1
    `;
    if (!found[0]) throw new Error("Partner prospect not found");
    if (["APPROVED", "DECLINED", "ARCHIVED"].includes(found[0].status)) {
      throw new Error("Evidence uploads are closed for this prospect status");
    }
    const safeName = data.filename.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "evidence";
    const key = `bridge-testing/partner-prospects/${data.prospectId}/${randomUUID()}-${safeName}`;
    const { signUpload } = await import("./oci-object-storage.server");
    const signed = await signUpload({ key, contentType: data.contentType, expiresIn: 900 });
    await writeAudit({
      actorUserId: actor.userId,
      action: "partner_prospect.evidence_upload_signed",
      entityType: "bridge_partner_prospect",
      entityId: data.prospectId,
      metadata: { item: data.item, contentType: data.contentType, byteSize: data.byteSize },
    });
    return { ...signed, prospectId: data.prospectId, item: data.item, filename: safeName, contentType: data.contentType, byteSize: data.byteSize };
  });

export const confirmPartnerEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    prospectId: z.string().uuid(),
    item: z.enum(EVIDENCE_ITEMS),
    objectKey: z.string().min(1).max(1024),
    filename: z.string().min(1).max(100),
    contentType: z.enum(["application/pdf", "image/jpeg", "image/png"]),
    byteSize: z.number().int().positive().max(25 * 1024 * 1024),
  }))
  .handler(async ({ context, data }) => {
    assertTestingOciEvidenceStorage();
    const actor = await partnerAdmin(context.userId, context.aal);
    const expectedPrefix = `bridge-testing/partner-prospects/${data.prospectId}/`;
    if (!data.objectKey.startsWith(expectedPrefix) || data.objectKey.includes("..")) {
      throw new Error("Evidence object key is outside the Testing prospect prefix");
    }
    const { verifyObject } = await import("./oci-object-storage.server");
    const object = await verifyObject(data.objectKey, data.contentType);
    if (object.byteSize !== data.byteSize) throw new Error("Uploaded evidence size does not match the submitted file");
    if (!object.etag) throw new Error("Evidence object could not be integrity-verified");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{ evidence_checklist: EvidenceItem[]; status: string }>`
        select evidence_checklist, status from public.bridge_partner_prospects
        where id = ${data.prospectId}::uuid for update
      `;
      const row = rows[0];
      if (!row) throw new Error("Partner prospect not found");
      if (["APPROVED", "DECLINED", "ARCHIVED"].includes(row.status)) throw new Error("Evidence uploads are closed");
      const checklist = Array.isArray(row.evidence_checklist) ? row.evidence_checklist : [];
      const index = checklist.findIndex((entry) => entry.item === data.item);
      if (index < 0) throw new Error("Evidence checklist item not found");
      const before = checklist[index]!;
      if (before.status === "VERIFIED") throw new Error("Verified evidence cannot be replaced");
      const evidenceId = randomUUID();
      const next: EvidenceItem[] = checklist.map((entry, i) => i === index ? {
        ...entry,
        status: "SUBMITTED",
        evidenceId,
        objectKey: data.objectKey,
        filename: data.filename,
        contentType: data.contentType,
        byteSize: data.byteSize,
        uploadedBy: actor.userId,
        uploadedAt: new Date().toISOString(),
        verifiedBy: undefined,
        verifiedAt: undefined,
        reviewNote: undefined,
      } : entry);
      await tx`
        update public.bridge_partner_prospects
        set evidence_checklist = ${JSON.stringify(next)}::jsonb,
            updated_by = ${actor.userId}, updated_at = now()
        where id = ${data.prospectId}::uuid
      `;
      await tx`
        insert into public.bridge_partner_prospect_events
          (prospect_id,event_type,actor_id,actor_type,reason,before_state,after_state)
        values (${data.prospectId}::uuid,'EVIDENCE_RECORDED',${actor.userId},${actorType(actor.internalRole)},
          ${"Evidence uploaded for: " + data.item},
          ${JSON.stringify(before)}::jsonb,${JSON.stringify(next[index])}::jsonb)
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "partner_prospect.evidence_recorded",
        entityType: "bridge_partner_prospect",
        entityId: data.prospectId,
        metadata: { item: data.item, evidenceId },
      }, tx);
    });
    return { ok: true };
  });

export const reviewPartnerEvidence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    prospectId: z.string().uuid(),
    evidenceId: z.string().uuid(),
    decision: z.enum(["VERIFY", "REJECT"]),
    reason: z.string().min(8).max(1000),
  }))
  .handler(async ({ context, data }) => {
    assertTestingOciEvidenceStorage();
    const actor = await partnerAdmin(context.userId, context.aal);
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{ evidence_checklist: EvidenceItem[]; status: string }>`
        select evidence_checklist, status from public.bridge_partner_prospects
        where id = ${data.prospectId}::uuid for update
      `;
      const row = rows[0];
      if (!row) throw new Error("Partner prospect not found");
      if (["APPROVED", "DECLINED", "ARCHIVED"].includes(row.status)) throw new Error("Evidence review is closed");
      const checklist = Array.isArray(row.evidence_checklist) ? row.evidence_checklist : [];
      const index = checklist.findIndex((entry) => entry.evidenceId === data.evidenceId);
      const current = checklist[index];
      if (!current || current.status !== "SUBMITTED" || !current.objectKey) throw new Error("Submitted evidence not found");
      if (current.uploadedBy === actor.userId) throw new Error("Evidence must be verified by a different Admin or Super Admin");
      if (data.decision === "VERIFY") {
        const { verifyObject } = await import("./oci-object-storage.server");
        const object = await verifyObject(current.objectKey, current.contentType);
        if (!object.etag || object.byteSize !== current.byteSize) throw new Error("Evidence object integrity check failed");
      }
      const updated = checklist.map((entry, i) => i === index ? {
        ...entry,
        status: data.decision === "VERIFY" ? "VERIFIED" : "REJECTED",
        verifiedBy: actor.userId,
        verifiedAt: new Date().toISOString(),
        reviewNote: data.reason,
      } : entry);
      await tx`
        update public.bridge_partner_prospects
        set evidence_checklist = ${JSON.stringify(updated)}::jsonb,
            updated_by = ${actor.userId}, updated_at = now()
        where id = ${data.prospectId}::uuid
      `;
      await tx`
        insert into public.bridge_partner_prospect_events
          (prospect_id,event_type,actor_id,actor_type,reason,before_state,after_state)
        values (${data.prospectId}::uuid,'EVIDENCE_RECORDED',${actor.userId},${actorType(actor.internalRole)},
          ${data.reason},${JSON.stringify(current)}::jsonb,${JSON.stringify(updated[index])}::jsonb)
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: `partner_prospect.evidence_${data.decision.toLowerCase()}`,
        entityType: "bridge_partner_prospect",
        entityId: data.prospectId,
        metadata: { evidenceId: data.evidenceId },
      }, tx);
    });
    return { ok: true };
  });

export const updatePartnerDueDiligence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.discriminatedUnion("field", [
    z.object({
      prospectId: z.string().uuid(),
      field: z.literal("legal_identity_status"),
      value: z.enum(["PENDING", "VERIFIED", "REJECTED"]),
      reason: z.string().min(8).max(1000),
    }),
    z.object({
      prospectId: z.string().uuid(),
      field: z.literal("financial_capacity_status"),
      value: z.enum(["NOT_VERIFIED", "UNDER_REVIEW", "VERIFIED", "REJECTED"]),
      reason: z.string().min(8).max(1000),
    }),
    z.object({
      prospectId: z.string().uuid(),
      field: z.literal("exhibitor_network_status"),
      value: z.enum(["NOT_VERIFIED", "UNDER_REVIEW", "VERIFIED", "REJECTED"]),
      reason: z.string().min(8).max(1000),
    }),
  ]))
  .handler(async ({ context, data }) => {
    assertTestingPartnerEnvironment();
    const actor = await partnerAdmin(context.userId, context.aal);
    if (data.field === "legal_identity_status" && data.value === "NOT_VERIFIED") throw new Error("Invalid legal identity status");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<Record<string, unknown>>`
        select id, created_by, status, ${tx(data.field)} from public.bridge_partner_prospects
        where id = ${data.prospectId}::uuid for update
      `;
      const row = rows[0];
      if (!row) throw new Error("Partner prospect not found");
      if (row.created_by === actor.userId) throw new Error("Due diligence must be recorded by an independent reviewer");
      const before = { [data.field]: row[data.field] };
      await tx`
        update public.bridge_partner_prospects
        set ${tx(data.field)} = ${data.value}, updated_by = ${actor.userId}, updated_at = now()
        where id = ${data.prospectId}::uuid
      `;
      await tx`
        insert into public.bridge_partner_prospect_events
          (prospect_id,event_type,actor_id,actor_type,reason,before_state,after_state)
        values (${data.prospectId}::uuid,'DUE_DILIGENCE_UPDATED',${actor.userId},${actorType(actor.internalRole)},
          ${data.reason},${JSON.stringify(before)}::jsonb,${JSON.stringify({ [data.field]: data.value })}::jsonb)
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "partner_prospect.due_diligence_updated",
        entityType: "bridge_partner_prospect",
        entityId: data.prospectId,
        metadata: { field: data.field, value: data.value },
      }, tx);
    });
    return { ok: true };
  });

export const reviewPartnerProspect = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    prospectId: z.string().uuid(),
    decision: z.enum(["UNDER_REVIEW", "APPROVED", "DECLINED"]),
    reason: z.string().min(8).max(1000),
  }))
  .handler(async ({ context, data }) => {
    assertTestingPartnerEnvironment();
    const actor = await partnerAdmin(context.userId, context.aal);
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; status: string; created_by: string; evidence_checklist: EvidenceItem[];
        legal_identity_status: string; financial_capacity_status: string;
        exhibitor_network_status: string; licensing_buyer_status: string;
      }>`
        select id,status,created_by,evidence_checklist,legal_identity_status,
          financial_capacity_status,exhibitor_network_status,licensing_buyer_status
        from public.bridge_partner_prospects where id = ${data.prospectId}::uuid for update
      `;
      const row = rows[0];
      if (!row) throw new Error("Partner prospect not found");
      if (row.created_by === actor.userId) throw new Error("Partner approval must be performed by an independent Admin or Super Admin");
      if (["APPROVED", "DECLINED", "ARCHIVED"].includes(row.status)) throw new Error("This prospect has already reached a terminal status");
      if (data.decision === "APPROVED") {
        const evidence = Array.isArray(row.evidence_checklist) ? row.evidence_checklist : [];
        if (evidence.length !== EVIDENCE_ITEMS.length || evidence.some((item) => item.status !== "VERIFIED")) {
          throw new Error("All seven due-diligence evidence items must be independently verified before approval");
        }
        if (
          row.legal_identity_status !== "VERIFIED" ||
          row.financial_capacity_status !== "VERIFIED" ||
          row.exhibitor_network_status !== "VERIFIED"
        ) throw new Error("Legal identity, financial capacity and exhibitor network must all be verified");
        if (evidence.some((item) => item.uploadedBy === actor.userId)) {
          throw new Error("Final partner approval must be independent of every evidence submitter");
        }
      }
      const eventType = data.decision === "APPROVED" ? "PARTNER_APPROVED"
        : data.decision === "DECLINED" ? "PARTNER_DECLINED" : "STATUS_CHANGED";
      await tx`
        update public.bridge_partner_prospects
        set status = ${data.decision}, updated_by = ${actor.userId}, updated_at = now()
        where id = ${data.prospectId}::uuid
      `;
      await tx`
        insert into public.bridge_partner_prospect_events
          (prospect_id,event_type,actor_id,actor_type,reason,before_state,after_state)
        values (${data.prospectId}::uuid,${eventType},${actor.userId},${actorType(actor.internalRole)},
          ${data.reason},${JSON.stringify({ status: row.status })}::jsonb,${JSON.stringify({ status: data.decision, licensing_buyer_status: row.licensing_buyer_status })}::jsonb)
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: `partner_prospect.${data.decision.toLowerCase()}`,
        entityType: "bridge_partner_prospect",
        entityId: data.prospectId,
        metadata: { reason: data.reason, licensingBuyerStatusUnchanged: true },
      }, tx);
    });
    return { ok: true, status: data.decision, licensingBuyerStatus: "PENDING" };
  });


export const requestPartnerEvidenceDownload = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ prospectId: z.string().uuid(), evidenceId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertTestingOciEvidenceStorage();
    await partnerAdmin(context.userId, context.aal);
    const sql = await getSql();
    const rows = await sql<{ evidence_checklist: EvidenceItem[] }>`
      select evidence_checklist from public.bridge_partner_prospects
      where id = ${data.prospectId}::uuid limit 1
    `;
    const items = rows[0]?.evidence_checklist ?? [];
    const evidence = items.find((item) => item.evidenceId === data.evidenceId);
    if (!evidence?.objectKey || !evidence.objectKey.startsWith(`bridge-testing/partner-prospects/${data.prospectId}/`)) {
      throw new Error("Evidence file not found");
    }
    const { signDownload } = await import("./oci-object-storage.server");
    return await signDownload({ key: evidence.objectKey, expiresIn: 300 });
  });
