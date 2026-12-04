import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { canMutateTitle, canReadTitle, type Actor } from "./rbac";
import { writeAudit } from "./audit";

const relationshipType = z.enum([
  "PRODUCER", "PRODUCTION_BANNER", "COPYRIGHT_OWNER", "CURRENT_RIGHTS_HOLDER",
  "AUTHORIZED_SIGNATORY", "BUYER", "DISTRIBUTOR", "INVESTOR",
]);
const claimInput = z.object({
  titleId: z.string().min(8).max(160),
  relationshipType,
  partyLegalName: z.string().trim().min(2).max(240),
  evidenceDocumentIds: z.array(z.string().min(1).max(200)).max(20).default([]),
  agreementReference: z.string().trim().max(240).optional(),
  effectiveFrom: z.string().date().optional(),
  effectiveTo: z.string().date().optional(),
  territoryCodes: z.array(z.string().trim().min(2).max(8)).max(100).default([]),
  languageCodes: z.array(z.string().trim().min(2).max(8)).max(50).default([]),
  platforms: z.array(z.string().trim().min(2).max(40)).max(30).default([]),
  windowStart: z.string().datetime().optional(),
  windowEnd: z.string().datetime().optional(),
  exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE", "NOT_GRANTED"]).default("NOT_GRANTED"),
});

function organizationPermission(actor: Actor, expected: "buyer" | "distributor" | "investor") {
  return !actor.internalRole && actor.accountType === expected && Boolean(actor.organizationId);
}

async function assertClaimAuthority(tx: Sql, actor: Actor, data: z.infer<typeof claimInput>) {
  const title = await tx<{
    id: string; owner_user_id: string; owner_account_type: string;
    owner_organization_id: string | null; status: string;
  }>`select id,owner_user_id,owner_account_type,owner_organization_id,status
    from bridge_titles where id=${data.titleId} for update`;
  const row = title[0];
  if (!row) throw new Error("Not found");

  if (data.evidenceDocumentIds.length) {
    const documents = await tx<{ id: string }>`select id
      from bridge_creator_documents
      where id = any(${data.evidenceDocumentIds}::text[])
        and status not in ('REVOKED','REJECTED')
        and (
          (owner_user_id = ${actor.userId} and owner_account_type = ${actor.accountType})
          or (owner_organization_id = ${actor.organizationId ?? null} and owner_organization_id is not null)
        )`;
    if (documents.length !== data.evidenceDocumentIds.length) {
      throw new Error("Every evidence reference must point to an active document owned by your account or organization");
    }
  }

  const ownerClaim = ["PRODUCER", "PRODUCTION_BANNER", "COPYRIGHT_OWNER", "CURRENT_RIGHTS_HOLDER", "AUTHORIZED_SIGNATORY"].includes(data.relationshipType);
  if (ownerClaim) {
    if (actor.internalRole || (actor.accountType !== "independent_creator" && actor.accountType !== "studio")) throw new Error("Only the title owner may submit ownership claims");
    if (!canMutateTitle(actor, {
      ownerUserId: row.owner_user_id,
      ownerAccountType: row.owner_account_type as "independent_creator" | "studio" | "buyer" | "distributor" | "investor",
      ownerOrganizationId: row.owner_organization_id,
    }, "title.update_own", "title.update_own")) throw new Error("Forbidden");
    return { partyUserId: actor.userId, partyOrganizationId: actor.organizationId ?? null };
  }

  const expected = data.relationshipType === "BUYER" ? "buyer" : data.relationshipType === "DISTRIBUTOR" ? "distributor" : "investor";
  if (expected === "investor") {
    if (actor.internalRole || actor.accountType !== "investor") throw new Error("Only an external Investor account may submit an investor relationship claim");
    return { partyUserId: actor.userId, partyOrganizationId: null };
  }
  if (!organizationPermission(actor, expected)) throw new Error("An active organization membership of the matching account type is required");
  const memberships = await tx<{ id: string; membership_role: string; legal_name: string }>`select m.id,m.membership_role,o.legal_name
    from bridge_organization_memberships m
    join bridge_organizations o on o.id=m.organization_id
    where m.organization_id=${actor.organizationId}::uuid
      and m.user_id=${actor.userId}
      and m.status='active'
      and o.status='active'
      and o.organization_type=${expected}
    limit 1`;
  const membership = memberships[0];
  if (!membership) throw new Error("Active organization membership required");
  const allowedRoles = expected === "distributor"
    ? ["owner", "admin", "distributor_acquisitions", "distributor_licensing"]
    : ["owner", "admin"];
  if (!allowedRoles.includes(membership.membership_role)) throw new Error("Your organization role cannot submit this relationship type");
  const normalize = (value: string) => value.normalize("NFKC").trim().replace(/\\s+/g, " ").toLocaleLowerCase();
  if (normalize(data.partyLegalName) !== normalize(membership.legal_name)) throw new Error("Party legal name must match the registered organization legal name");
  return { partyUserId: actor.userId, partyOrganizationId: actor.organizationId! };
}

export const submitTitleRelationshipClaim = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(claimInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (data.effectiveFrom && data.effectiveTo && data.effectiveTo < data.effectiveFrom) throw new Error("Invalid effective date range");
    if (data.windowStart && data.windowEnd && Date.parse(data.windowEnd) <= Date.parse(data.windowStart)) throw new Error("Invalid licensing window");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const party = await assertClaimAuthority(tx, actor, data);
      const [created] = await tx<{ id: string }>`insert into bridge_title_relationships
        (title_id,relationship_type,party_user_id,party_organization_id,party_legal_name,claimed_by,status_changed_by,
         evidence_document_ids,agreement_reference,effective_from,effective_to)
        values (${data.titleId},${data.relationshipType},${party.partyUserId},${party.partyOrganizationId},
          ${data.partyLegalName},${actor.userId},${actor.userId},${data.evidenceDocumentIds},
          ${data.agreementReference ?? null},${data.effectiveFrom ?? null},${data.effectiveTo ?? null})
        returning id::text as id`;
      if (!created) throw new Error("Relationship claim could not be created");
      await tx`insert into bridge_title_relationship_scopes
        (relationship_id,territory_codes,language_codes,platforms,window_start,window_end,exclusivity,created_by)
        values (${created.id}::uuid,${data.territoryCodes},${data.languageCodes},${data.platforms},
          ${data.windowStart ?? null},${data.windowEnd ?? null},${data.exclusivity},${actor.userId})`;
      await tx`update bridge_title_relationships set relationship_status='UNDER_LEGAL_REVIEW',status_changed_by=${actor.userId}
        where id=${created.id}::uuid`;
      await writeAudit({ actorUserId: actor.userId, action: "relationship.submitted_for_legal_review",
        entityType: "bridge_title_relationship", entityId: created.id,
        metadata: { titleId: data.titleId, relationshipType: data.relationshipType } }, tx);
      return { relationshipId: created.id, status: "UNDER_LEGAL_REVIEW" as const };
    });
  });

const reviewInput = z.object({
  relationshipId: z.string().uuid(),
  decision: z.enum(["VERIFY", "REJECT"]),
  note: z.string().trim().min(8).max(2000),
});

export const reviewTitleRelationship = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reviewInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Legal Reviewer role required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [relationship] = await tx<{
        id: string; title_id: string; claimed_by: string; relationship_status: string;
      }>`select id::text as id,title_id,claimed_by,relationship_status
        from bridge_title_relationships where id=${data.relationshipId}::uuid for update`;
      if (!relationship) throw new Error("Not found");
      if (relationship.claimed_by === actor.userId) throw new Error("A Legal Reviewer cannot review their own submission");
      if (relationship.relationship_status !== "UNDER_LEGAL_REVIEW") throw new Error("Only submitted claims can be reviewed");
      const verified = data.decision === "VERIFY";
      await tx`update bridge_title_relationships
        set relationship_status=${verified ? "LEGALLY_VERIFIED" : "REJECTED"},
            status_changed_by=${actor.userId},
            verified_by=${verified ? actor.userId : null},
            verified_at=${verified ? new Date().toISOString() : null},
            verification_notes=${data.note}
        where id=${data.relationshipId}::uuid`;
      await writeAudit({ actorUserId: actor.userId,
        action: verified ? "relationship.legally_verified" : "relationship.rejected",
        entityType: "bridge_title_relationship", entityId: data.relationshipId,
        metadata: { titleId: relationship.title_id, note: data.note } }, tx);
      return { status: verified ? "LEGALLY_VERIFIED" as const : "REJECTED" as const };
    });
  });

export const revokeTitleRelationship = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ relationshipId: z.string().uuid(), reason: z.string().trim().min(8).max(2000) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [relationship] = await tx<{
        id: string; title_id: string; claimed_by: string; party_user_id: string | null;
        party_organization_id: string | null; relationship_status: string;
        owner_user_id: string; owner_account_type: string; owner_organization_id: string | null;
      }>`select r.id::text as id,r.title_id,r.claimed_by,r.party_user_id,r.party_organization_id,r.relationship_status,
        t.owner_user_id,t.owner_account_type,t.owner_organization_id
        from bridge_title_relationships r join bridge_titles t on t.id=r.title_id
        where r.id=${data.relationshipId}::uuid for update of r`;
      if (!relationship) throw new Error("Not found");
      const legal = actor.internalRole === "legal_reviewer";
      const owner = canMutateTitle(actor, {
        ownerUserId: relationship.owner_user_id,
        ownerAccountType: relationship.owner_account_type as "independent_creator" | "studio" | "buyer" | "distributor" | "investor",
        ownerOrganizationId: relationship.owner_organization_id,
      }, "title.update_own", "title.update_own");
      const claimant = relationship.claimed_by === actor.userId || relationship.party_user_id === actor.userId ||
        Boolean(actor.organizationId && relationship.party_organization_id === actor.organizationId);
      if (!legal && !owner && !claimant) throw new Error("Forbidden");
      if (relationship.relationship_status === "REVOKED") throw new Error("Relationship is already revoked");
      await tx`update bridge_title_relationships set relationship_status='REVOKED',
        status_changed_by=${actor.userId},revoked_by=${actor.userId},revoked_at=now(),revocation_reason=${data.reason}
        where id=${data.relationshipId}::uuid`;
      await writeAudit({ actorUserId: actor.userId, action: "relationship.revoked",
        entityType: "bridge_title_relationship", entityId: data.relationshipId,
        metadata: { titleId: relationship.title_id, reason: data.reason } }, tx);
      return { status: "REVOKED" as const };
    });
  });

export const listTitleRelationships = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8).max(160) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || (!canReadTitle(actor, title) && actor.internalRole !== "legal_reviewer" && actor.internalRole !== "admin" && actor.internalRole !== "super_admin")) throw new Error("Not found");
    const sql = await getSql();
    const rows = await sql<{
      id: string; relationship_type: string; party_legal_name: string; relationship_status: string;
      claimed_by: string; party_user_id: string | null; party_organization_id: string | null;
      evidence_document_ids: string[]; agreement_reference: string | null; effective_from: string | null;
      effective_to: string | null; verification_notes: string | null; created_at: string | Date;
    }>`select id::text as id,relationship_type,party_legal_name,relationship_status,claimed_by,party_user_id,
      party_organization_id,evidence_document_ids,agreement_reference,effective_from,effective_to,
      case when ${actor.internalRole === "legal_reviewer" || actor.internalRole === "admin" || actor.internalRole === "super_admin"}
        then verification_notes else null end as verification_notes,created_at
      from bridge_title_relationships where title_id=${data.titleId}
      and (${actor.internalRole === "legal_reviewer" || actor.internalRole === "admin" || actor.internalRole === "super_admin"}
        or claimed_by=${actor.userId} or party_user_id=${actor.userId}
        or party_organization_id=${actor.organizationId ?? null}::uuid)
      order by created_at desc`;
    return { relationships: rows.map((r) => ({ ...r, createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at) })) };
  });

/** Legal review queue is deliberately invisible to every role except Legal Reviewer. */
export const listLegalRelationshipReviewQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Legal Reviewer role required");
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; relationship_type: string;
      party_legal_name: string; claimed_by: string; evidence_document_ids: string[];
      agreement_reference: string | null; effective_from: string | null;
      effective_to: string | null; created_at: string | Date;
    }>`select r.id::text as id,r.title_id,t.name as title_name,r.relationship_type,
      r.party_legal_name,r.claimed_by,r.evidence_document_ids,r.agreement_reference,
      r.effective_from,r.effective_to,r.created_at
      from bridge_title_relationships r
      join bridge_titles t on t.id=r.title_id
      where r.relationship_status='UNDER_LEGAL_REVIEW'
      order by r.created_at asc limit 200`;
    return { queue: rows.map((r) => ({ ...r, createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at) })) };
  });

export const listMyDistributorRelationships = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "distributor" || !actor.organizationId) throw new Error("Distributor organization access required");
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; relationship_type: string;
      party_legal_name: string; relationship_status: string; created_at: string | Date;
    }>`select r.id::text as id,r.title_id,t.name as title_name,r.relationship_type,
      r.party_legal_name,r.relationship_status,r.created_at
      from bridge_title_relationships r join bridge_titles t on t.id=r.title_id
      where r.party_organization_id=${actor.organizationId}::uuid
      order by r.created_at desc limit 200`;
    return { relationships: rows.map((r) => ({ ...r, createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at) })) };
  });
