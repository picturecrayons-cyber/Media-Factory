import type { Sql } from "@/lib/db";
import type { Actor } from "./rbac";

/**
 * Rights approval is an independent Legal Reviewer action.
 * Admin and Super Admin can assign/revoke reviewers, but cannot substitute
 * themselves for the assigned reviewer in the approval workflow.
 */
export async function requireActiveTitleLegalReviewerAssignment(
  tx: Sql,
  actor: Actor,
  titleId: string,
): Promise<string> {
  if (actor.internalRole !== "legal_reviewer") {
    throw new Error("Only a Legal Reviewer can perform independent rights approval");
  }

  const [assignment] = await tx<{ id: string }>`select id
    from bridge_title_legal_reviewer_assignments
    where title_id=${titleId}
      and reviewer_user_id=${actor.userId}
      and reviewer_role='LEGAL'
      and status='ACTIVE'
      and revoked_at is null
    limit 1
    for update`;

  if (!assignment) {
    throw new Error("An active title-specific Legal Reviewer assignment is required");
  }

  return assignment.id;
}
