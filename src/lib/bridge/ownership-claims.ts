import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { assertPermission } from "./rbac";




/** Read-only legal evidence scope; Admin may inspect but cannot decide claims. */
export function assertLegalEvidenceReader(actor: { emailVerified: boolean; internalRole: string | null }): void {
  if (!actor.emailVerified || !["legal_reviewer", "admin"].includes(actor.internalRole ?? "")) {
    throw new Error("Authorized internal legal evidence access required");
  }
}

/** Safe claimant-only summary. Never returns evidence documents, legal notes or asset keys. */
export const listCreatorOwnershipClaims = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "independent_creator") {
      throw new Error("Creator account required");
    }
    assertPermission(actor, "title.read_own");
    const sql = await getSql();
    const rows = await sql<{
      claim_id: string;
      title_id: string;
      title_name: string;
      title_year: number | null;
      title_status: string;
      claim_status: string;
      claimed_relationship: string;
      evidence_status: string;
      submitted_at: string | Date;
      updated_at: string | Date;
    }>`
      select c.id as claim_id, c.title_id, t.name as title_name, t.year as title_year,
        t.status as title_status, c.status as claim_status, c.claimed_relationship,
        coalesce(ev.evidence_status, 'PENDING_VERIFICATION') as evidence_status,
        c.submitted_at, c.updated_at
      from public.bridge_independent_title_claims c
      join public.bridge_titles t on t.id = c.title_id
      left join lateral (
        select case
          when count(*) = 0 then 'PENDING_VERIFICATION'
          when bool_and(e.verification_status = 'VERIFIED'
            and e.verified_byte_size = e.expected_byte_size
            and e.sha256 ~ '^[0-9a-fA-F]{64}
      where c.claimant_user_id = ${actor.userId}
      order by c.updated_at desc
      limit 100
    `;
    return { claims: rows.map((row) => ({
      claimId: row.claim_id,
      submissionId: row.claim_id,
      titleId: row.title_id,
      titleName: row.title_name,
      year: row.title_year,
      titleStatus: row.title_status,
      claimStatus: row.claim_status,
      evidenceStatus: row.evidence_status,
      claimedRelationship: row.claimed_relationship,
      submittedAt: row.submitted_at instanceof Date ? row.submitted_at.toISOString() : String(row.submitted_at),
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    })) };
  });


/** Legal-review queue. Admin may inspect; only the Legal Reviewer decision route can approve or reject. */
export const listLegalOwnershipClaimQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertLegalEvidenceReader(actor);
    const sql = await getSql();
    const claims = await sql<{
      id: string; title_id: string; title_name: string; claimant_user_id: string;
      claimant_account_type: string; claimed_relationship: string; claimed_rights_scope: string;
      status: string; submitted_at: string | Date;
    }>`
      select c.id, c.title_id, t.name as title_name, c.claimant_user_id,
        c.claimant_account_type, c.claimed_relationship, c.claimed_rights_scope::text as claimed_rights_scope,
        c.status, c.submitted_at
      from public.bridge_independent_title_claims c
      join public.bridge_titles t on t.id = c.title_id
      where c.status in ('PENDING','UNDER_REVIEW','NEEDS_INFORMATION')
      order by c.submitted_at asc
      limit 100
    `;
    const claimIds = claims.map((claim) => claim.id);
    if (claimIds.length === 0) return { claims: [] };
    const evidence = await sql<{
      id: string; claim_id: string; category: string; original_file_name: string;
      object_key: string; storage_bucket: string; content_type: string;
      expected_byte_size: number; verified_byte_size: number | null;
      sha256: string | null; verification_status: string; verified_at: string | Date | null;
    }>`
      select id, claim_id, category, original_file_name, object_key, storage_bucket,
        content_type, expected_byte_size, verified_byte_size, sha256,
        verification_status, verified_at
      from public.bridge_independent_title_claim_evidence
      where claim_id = any(${claimIds}::uuid[])
      order by created_at asc
    `;
    const titleIds = [...new Set(claims.map((claim) => claim.title_id))];
    const legalDocuments = await sql<{
      id: string; title_id: string; document_type: string; file_name: string;
      object_key: string; content_type: string; byte_size: number | null;
      status: string; verified_at: string | Date | null;
    }>`
      select id, title_id, document_type, file_name, object_key, content_type,
        byte_size, status, verified_at
      from public.bridge_legal_evidence_documents
      where title_id = any(${titleIds}::text[])
      order by created_at asc
    `;
    return {
      claims: claims.map((claim) => ({
        ...claim,
        submittedAt: claim.submitted_at instanceof Date ? claim.submitted_at.toISOString() : String(claim.submitted_at),
        evidence: evidence.filter((item) => item.claim_id === claim.id),
        legalDocuments: legalDocuments.filter((item) => item.title_id === claim.title_id),
      })),
    };
  });

            and e.verified_at is not null) then 'VERIFIED'
          else 'PENDING_VERIFICATION'
        end as evidence_status
        from public.bridge_independent_title_claim_evidence e
        where e.claim_id = c.id
      ) ev on true
      where c.claimant_user_id = ${actor.userId}
      order by c.updated_at desc
      limit 100
    `;
    return { claims: rows.map((row) => ({
      claimId: row.claim_id,
      titleId: row.title_id,
      titleName: row.title_name,
      year: row.title_year,
      titleStatus: row.title_status,
      claimStatus: row.claim_status,
      claimedRelationship: row.claimed_relationship,
      submittedAt: row.submitted_at instanceof Date ? row.submitted_at.toISOString() : String(row.submitted_at),
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    })) };
  });


/** Legal-review queue. Admin may inspect; only the Legal Reviewer decision route can approve or reject. */
export const listLegalOwnershipClaimQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertLegalEvidenceReader(actor);
    const sql = await getSql();
    const claims = await sql<{
      id: string; title_id: string; title_name: string; claimant_user_id: string;
      claimant_account_type: string; claimed_relationship: string; claimed_rights_scope: string;
      status: string; submitted_at: string | Date;
    }>`
      select c.id, c.title_id, t.name as title_name, c.claimant_user_id,
        c.claimant_account_type, c.claimed_relationship, c.claimed_rights_scope::text as claimed_rights_scope,
        c.status, c.submitted_at
      from public.bridge_independent_title_claims c
      join public.bridge_titles t on t.id = c.title_id
      where c.status in ('PENDING','UNDER_REVIEW','NEEDS_INFORMATION')
      order by c.submitted_at asc
      limit 100
    `;
    const claimIds = claims.map((claim) => claim.id);
    if (claimIds.length === 0) return { claims: [] };
    const evidence = await sql<{
      id: string; claim_id: string; category: string; original_file_name: string;
      object_key: string; storage_bucket: string; content_type: string;
      expected_byte_size: number; verified_byte_size: number | null;
      sha256: string | null; verification_status: string; verified_at: string | Date | null;
    }>`
      select id, claim_id, category, original_file_name, object_key, storage_bucket,
        content_type, expected_byte_size, verified_byte_size, sha256,
        verification_status, verified_at
      from public.bridge_independent_title_claim_evidence
      where claim_id = any(${claimIds}::uuid[])
      order by created_at asc
    `;
    const titleIds = [...new Set(claims.map((claim) => claim.title_id))];
    const legalDocuments = await sql<{
      id: string; title_id: string; document_type: string; file_name: string;
      object_key: string; content_type: string; byte_size: number | null;
      status: string; verified_at: string | Date | null;
    }>`
      select id, title_id, document_type, file_name, object_key, content_type,
        byte_size, status, verified_at
      from public.bridge_legal_evidence_documents
      where title_id = any(${titleIds}::text[])
      order by created_at asc
    `;
    return {
      claims: claims.map((claim) => ({
        ...claim,
        submittedAt: claim.submitted_at instanceof Date ? claim.submitted_at.toISOString() : String(claim.submitted_at),
        evidence: evidence.filter((item) => item.claim_id === claim.id),
        legalDocuments: legalDocuments.filter((item) => item.title_id === claim.title_id),
      })),
    };
  });
