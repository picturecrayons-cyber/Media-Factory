import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import type { Actor } from "./rbac";

export type PendingOwnershipClaimRow = {
  claim_id: string;
  title_id: string;
  title_name: string;
  title_name_ml: string | null;
  submission_status: string;
  evidence_status: string | null;
  submitted_at: string | Date | null;
};

export type PendingOwnershipClaim = {
  claimId: string;
  titleId: string;
  titleName: string;
  titleNameMl: string | null;
  claimStatus: string;
  evidenceStatus: string;
  nextAction: "SUBMIT_OWNERSHIP_EVIDENCE" | "AWAITING_LEGAL_REVIEW" | "CONTACT_BRIDGE_SUPPORT";
  submittedAt: string | null;
};

/** Pending claims are a separate claimant-owned view, never an ownership grant. */
export function canReadOwnPendingOwnershipClaims(actor: Actor): boolean {
  return actor.emailVerified &&
    !actor.internalRole &&
    (actor.accountType === "independent_creator" || actor.accountType === "studio");
}

export function mapPendingOwnershipClaim(row: PendingOwnershipClaimRow): PendingOwnershipClaim {
  const evidenceStatus = row.evidence_status || "PENDING_VERIFICATION";
  const nextAction: PendingOwnershipClaim["nextAction"] =
    evidenceStatus === "PENDING_VERIFICATION"
      ? "SUBMIT_OWNERSHIP_EVIDENCE"
      : evidenceStatus === "SUBMITTED"
        ? "AWAITING_LEGAL_REVIEW"
        : "CONTACT_BRIDGE_SUPPORT";

  return {
    claimId: row.claim_id,
    titleId: row.title_id,
    titleName: row.title_name,
    titleNameMl: row.title_name_ml,
    claimStatus: row.submission_status,
    evidenceStatus,
    nextAction,
    submittedAt: row.submitted_at
      ? row.submitted_at instanceof Date
        ? row.submitted_at.toISOString()
        : String(row.submitted_at)
      : null,
  };
}

/**
 * Returns only the authenticated claimant's pending ownership claims.
 * The query intentionally excludes canonical owner identity, legal-case notes,
 * reviewer decisions, evidence object references and grant details.
 */
export const listMyPendingOwnershipClaims = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canReadOwnPendingOwnershipClaims(actor)) throw new Error("Forbidden");

    const sql = await getSql();
    const rows = await sql<PendingOwnershipClaimRow>`
      select
        s.id as claim_id,
        s.title_id,
        t.name as title_name,
        t.name_ml as title_name_ml,
        s.submission_status,
        s.details->>'ownership_evidence_status' as evidence_status,
        s.submitted_at
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id = s.title_id
      where s.owner_user_id = ${actor.userId}
        and s.details->>'mapping_type' = 'creator_workspace_ownership_claim'
        and s.submission_status in ('DRAFT', 'SUBMITTED', 'PENDING_REVIEW')
      order by s.updated_at desc
      limit 50
    `;

    return { claims: rows.map(mapPendingOwnershipClaim) };
  });
