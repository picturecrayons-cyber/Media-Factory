import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { assertPermission } from "./rbac";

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
