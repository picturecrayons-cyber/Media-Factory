import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { assertPermission } from "./rbac";
import { assertLegalOwnershipReviewer } from "./ownership-claims-policy";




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
      submission_id: string;
      title_id: string;
      title_name: string;
      title_year: number | null;
      title_status: string;
      submission_status: string;
      evidence_status: string | null;
      created_at: string | Date;
      updated_at: string | Date;
    }>`
      select s.id as submission_id, s.title_id, t.name as title_name, t.year as title_year,
        t.status as title_status, s.submission_status,
        s.details->>'ownership_evidence_status' as evidence_status,
        s.created_at, s.updated_at
      from public.bridge_title_owner_submissions s
      join public.bridge_titles t on t.id = s.title_id
      where s.owner_user_id = ${actor.userId}
        and s.details->>'mapping_type' = 'creator_workspace_ownership_claim'
      order by s.updated_at desc
      limit 100
    `;
    return { claims: rows.map((row) => ({
      submissionId: row.submission_id,
      titleId: row.title_id,
      titleName: row.title_name,
      year: row.title_year,
      titleStatus: row.title_status,
      claimStatus: row.submission_status,
      evidenceStatus: row.evidence_status ?? "PENDING_VERIFICATION",
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    })) };
  });


/** Legal-review queue. Restricted evidence and reviewer data never leave this Legal Reviewer-only server function. */
export const listLegalOwnershipClaimQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertLegalOwnershipReviewer(actor);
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
      where c.status = 'PENDING'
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

const reviewClaimSchema = z.object({
  claimId: z.string().uuid(),
  decision: z.enum(["APPROVED", "REJECTED"]),
  decisionReason: z.string().trim().min(10).max(2000),
  reviewerNotes: z.string().max(4000).optional(),
});

/** Approval/rejection is a single database transaction; only Legal Reviewer may invoke it. */
export const reviewIndependentTitleClaim = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reviewClaimSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertLegalEvidenceReader(actor);
    const sql = await getSql();
    const rows = await sql.query<{ result: { claim_id: string; title_id: string; decision: string; verified_owner_association_created: boolean } }>(
      "select bridge_private.review_independent_title_claim($1::uuid, $2::text, $3::text, $4::text, $5::text) as result",
      [data.claimId, actor.userId, data.decision, data.decisionReason, data.reviewerNotes ?? null],
    );
    if (!rows[0]) throw new Error("Claim review did not return a result");
    return rows[0].result;
  });
