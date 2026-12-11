import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";

const reviewEvidenceInput = z.object({
  titleId: z.string().trim().min(8).max(160),
  sourceKind: z.enum(["creator_document", "production_asset"]),
  documentId: z.string().trim().min(1).max(160),
  decision: z.enum([
    "ACCEPTED_AS_EVIDENCE",
    "REQUEST_CHANGES",
    "REJECTED_AS_EVIDENCE",
  ]),
  reason: z.string().trim().min(8).max(2000),
});

/**
 * Records an independent Legal evidence decision.
 *
 * This is deliberately separate from title-licence approval and publication:
 * it appends a review record only. It never changes a document, rights grant,
 * title licence, QC result, destination authorization, or publication state.
 * Database trigger bridge_enforce_legal_evidence_review_independence performs
 * the authoritative role, ownership, uploader, and title-link checks.
 */
export const reviewLegalEvidence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reviewEvidenceInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.rights_review");
    // Private evidence review is restricted to the appointed Legal Reviewer role.
    // Super Admin can manage workflow gates but cannot substitute for independent counsel.
    if (actor.internalRole !== "legal_reviewer") throw new Error("Forbidden: Legal Reviewer role required");

    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [title] = await tx<{ id: string }>`
        select id from bridge_titles where id = ${data.titleId} for update
      `;
      if (!title) throw new Error("Title not found");

      if (data.sourceKind === "creator_document") {
        const [document] = await tx<{ id: string }>`
          select d.id
          from bridge_creator_documents d
          join bridge_title_document_links link
            on link.document_id = d.id and link.title_id = ${data.titleId}
          where d.id = ${data.documentId}
            and d.status = 'VERIFIED'
            and d.revoked_at is null
          limit 1
        `;
        if (!document) {
          throw new Error("A verified, active document linked to this title is required");
        }
      } else {
        const [asset] = await tx<{ id: string }>`
          select id
          from bridge_production_assets
          where id::text = ${data.documentId}
            and title_id = ${data.titleId}
          limit 1
        `;
        if (!asset) throw new Error("Production evidence asset does not belong to this title");
      }

      // The database trigger independently enforces Legal Reviewer/Super Admin
      // identity and prevents the owner/uploader from reviewing their own evidence.
      const [review] = await tx<{ id: string; reviewed_at: string | Date }>`
        insert into bridge_legal_evidence_reviews (
          title_id, source_kind, document_id, decision, reason, reviewer_user_id
        ) values (
          ${data.titleId}, ${data.sourceKind}, ${data.documentId},
          ${data.decision}, ${data.reason}, ${actor.userId}
        )
        returning id, reviewed_at
      `;

      await tx`
        insert into bridge_audit_logs (
          actor_user_id, action, entity_type, entity_id, metadata
        ) values (
          ${actor.userId},
          'legal.evidence_review_recorded',
          'bridge_title',
          ${data.titleId},
          ${JSON.stringify({
            reviewId: review.id,
            sourceKind: data.sourceKind,
            documentId: data.documentId,
            decision: data.decision,
          })}::jsonb
        )
      `;

      return {
        reviewId: review.id,
        decision: data.decision,
        reviewedAt: new Date(review.reviewed_at).toISOString(),
        titleId: data.titleId,
        // Explicitly communicate the limited effect of this operation.
        titleLicenseChanged: false,
        rightsGrantChanged: false,
        publicationAuthorized: false,
      };
    });
  });
