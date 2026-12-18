import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { canReadLegalReviewData, hasPermission } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

async function legalActorFor(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canReadLegalReviewData(actor) || !hasPermission(actor, "title.rights_review")) {
    throw new Error("Forbidden");
  }
  return actor;
}

export const listLegalCasesReadOnly = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await legalActorFor(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      title_language: string;
      title_status: string;
      status: string;
      classification: string | null;
      evidence: unknown;
      restrictions: unknown;
      reviewed_by: string | null;
      reviewed_at: string | Date | null;
      created_at: string | Date;
    }>`
      select lc.id, lc.title_id, t.name as title_name, t.language as title_language,
        t.status as title_status, lc.status, lc.classification, lc.evidence,
        lc.restrictions, lc.reviewed_by, lc.reviewed_at, lc.created_at
      from bridge_legal_cases lc
      join bridge_titles t on t.id = lc.title_id
      order by lc.created_at desc limit 300
    `;
    return rows.map((row) => ({
      ...row,
      reviewed_at: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
      created_at: new Date(row.created_at).toISOString(),
    }));
  });

export const listOwnershipEvidenceReadOnly = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await legalActorFor(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      title_language: string;
      title_status: string;
      submission_status: string;
      details: unknown;
      owner_user_id: string;
      owner_organization_id: string | null;
      submitted_at: string | Date | null;
      updated_at: string | Date;
    }>`
      select s.id, s.title_id, t.name as title_name, t.language as title_language,
        t.status as title_status, s.submission_status, s.details,
        s.owner_user_id, s.owner_organization_id, s.submitted_at, s.updated_at
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id = s.title_id
      order by s.updated_at desc limit 300
    `;
    return rows.map((row) => ({
      ...row,
      submitted_at: row.submitted_at ? new Date(row.submitted_at).toISOString() : null,
      updated_at: new Date(row.updated_at).toISOString(),
    }));
  });

export const listApprovedLegalRecordsReadOnly = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await legalActorFor(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      language: string;
      title_status: string;
      legal_status: string;
      reviewed_at: string | Date | null;
      reviewed_by: string | null;
    }>`
      select lc.id, lc.title_id, t.name as title_name, t.language,
        t.status as title_status, lc.status as legal_status,
        lc.reviewed_at, lc.reviewed_by
      from bridge_legal_cases lc
      join bridge_titles t on t.id = lc.title_id
      where upper(lc.status) = 'APPROVED'
      order by lc.reviewed_at desc nulls last limit 300
    `;
    return rows.map((row) => ({
      ...row,
      reviewed_at: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
    }));
  });
