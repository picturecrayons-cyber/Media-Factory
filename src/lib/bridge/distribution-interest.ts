import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { canOperateOnTitle } from "./rbac";
import { writeAudit } from "./audit";

const requestInput = z.object({
  titleId: z.string().min(8),
  targetPlatform: z.string().trim().min(2).max(160),
  territories: z.array(z.string().trim().min(2).max(80)).min(1).max(20),
  languages: z.array(z.string().trim().min(2).max(80)).min(1).max(20),
  exploitationTypes: z.array(z.enum(["SVOD","TVOD","AVOD","FREE_AD_SUPPORTED","BROADCAST","THEATRICAL","INSTITUTIONAL","OTHER"])).min(1).max(10),
  ownerNotes: z.string().trim().max(2000).default(""),
});
const reviewerRoles = new Set(["admin","super_admin","legal_reviewer"]);
const decisionInput = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["START_REVIEW","REQUEST_INFORMATION","OPEN_DISCUSSION","DECLINE","CLOSE"]),
  ownerMessage: z.string().trim().max(1200).optional(),
  reviewerNote: z.string().trim().max(2000).optional(),
});

async function assertOwnerScope(actor: Awaited<ReturnType<typeof requireVerifiedActor>>, title: NonNullable<Awaited<ReturnType<typeof loadTitle>>>, tx?: Awaited<ReturnType<typeof getSql>>) {
  if (actor.internalRole || !["independent_creator","studio"].includes(actor.accountType) ||
      title.ownerAccountType !== actor.accountType ||
      !canOperateOnTitle(actor,title,"title.update_own","title.license")) {
    throw new Error("Verified title owner or authorized Studio member required");
  }
  if (title.ownerAccountType === "studio") {
    if (!title.ownerOrganizationId || actor.accountType !== "studio" || actor.organizationId !== title.ownerOrganizationId) {
      throw new Error("Active Studio organization membership required");
    }
    const db = tx ?? await getSql();
    const membership = await db<{ active: boolean }>`
      select exists(select 1 from bridge_organization_memberships
        where organization_id=${title.ownerOrganizationId}::uuid
          and user_id=${actor.userId} and status='active') as active
    `;
    if (!membership[0]?.active) throw new Error("Active Studio organization membership required");
  } else if (title.ownerUserId !== actor.userId) {
    throw new Error("Only the verified title owner can submit this request");
  }
}

export const submitDistributionInterestRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(requestInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Title not found");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      await assertOwnerScope(actor,title,tx);
      const rows = await tx<{ id: string }>`
        insert into bridge_distribution_interest_requests
          (title_id,owner_user_id,owner_account_type,owner_organization_id,target_platform,
           territories,languages,exploitation_types,owner_notes,submitted_by)
        values (${title.id},${actor.userId},${actor.accountType},
          ${actor.accountType === "studio" ? actor.organizationId ?? null : null},
          ${data.targetPlatform},${data.territories},${data.languages},
          ${data.exploitationTypes},${data.ownerNotes},${actor.userId})
        returning id
      `;
      const requestId = rows[0]?.id;
      if (!requestId) throw new Error("Unable to submit distribution interest request");
      await tx`
        insert into bridge_distribution_interest_events
          (request_id,actor_user_id,action,from_status,to_status,note)
        values (${requestId}::uuid,${actor.userId},'SUBMITTED',null,'SUBMITTED',null)
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution_interest.submitted",
        entityType: "bridge_distribution_interest_request",
        entityId: requestId,
        metadata: { titleId: title.id, targetPlatform: data.targetPlatform },
      },tx);
      return { requestId, status: "SUBMITTED" as const };
    });
  });

export const respondToDistributionInterestRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ requestId: z.string().uuid(), response: z.string().trim().min(2).max(2000) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator","studio"].includes(actor.accountType)) {
      throw new Error("Creator or Studio owner account required");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; title_id: string; status: string }>`
        select id,title_id,status from bridge_distribution_interest_requests
        where id=${data.requestId}::uuid for update
      `;
      const request = rows[0];
      if (!request || request.status !== "NEEDS_INFORMATION") {
        throw new Error("This request is not awaiting owner information");
      }
      const title = await loadTitle(request.title_id);
      if (!title) throw new Error("Distribution request not found");
      await assertOwnerScope(actor,title,tx);
      await tx`
        update bridge_distribution_interest_requests
        set owner_response=${data.response},status='UNDER_REVIEW',updated_at=now()
        where id=${request.id}::uuid and status='NEEDS_INFORMATION'
      `;
      await tx`
        insert into bridge_distribution_interest_events
          (request_id,actor_user_id,action,from_status,to_status,note)
        values (${request.id}::uuid,${actor.userId},'OWNER_INFORMATION_PROVIDED','NEEDS_INFORMATION','UNDER_REVIEW',${data.response})
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution_interest.owner_information_provided",
        entityType: "bridge_distribution_interest_request",
        entityId: request.id,
        metadata: { titleId: request.title_id },
      },tx);
      return { responded: true as const, status: "UNDER_REVIEW" as const };
    });
  });

export const listMyDistributionInterestRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator","studio"].includes(actor.accountType)) {
      throw new Error("Creator or Studio account required");
    }
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; target_platform: string;
      territories: string[]; languages: string[]; exploitation_types: string[];
      status: string; owner_message: string | null; owner_response: string | null; created_at: string | Date;
    }>`
      select r.id,r.title_id,t.name as title_name,r.target_platform,r.territories,
        r.languages,r.exploitation_types,r.status,r.owner_message,r.owner_response,r.created_at
      from bridge_distribution_interest_requests r
      join bridge_titles t on t.id=r.title_id
      where (r.owner_user_id=${actor.userId} and r.owner_account_type='independent_creator' and ${actor.accountType === "independent_creator"})
        or (r.owner_account_type='studio' and r.owner_organization_id=${actor.organizationId ?? null}::uuid
            and ${actor.accountType === "studio"} and ${actor.organizationId ?? null}::text is not null)
      order by r.created_at desc limit 100
    `;
    return { requests: rows };
  });

export const listDistributionInterestReviewQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.internalRole || !reviewerRoles.has(actor.internalRole)) {
      throw new Error("Authorized Bridge Legal, Admin or Super Admin reviewer required");
    }
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; owner_name: string | null;
      owner_email: string | null; organization_name: string | null; target_platform: string;
      territories: string[]; languages: string[]; exploitation_types: string[];
      owner_notes: string; status: string; owner_message: string | null; owner_response: string | null;
      reviewer_note: string | null; created_at: string | Date;
    }>`
      select r.id,r.title_id,t.name as title_name,p.display_name as owner_name,
        p.email as owner_email,o.legal_name as organization_name,r.target_platform,
        r.territories,r.languages,r.exploitation_types,r.owner_notes,r.status,
        r.owner_message,r.owner_response,r.reviewer_note,r.created_at
      from bridge_distribution_interest_requests r
      join bridge_titles t on t.id=r.title_id
      left join bridge_profiles p on p.user_id=r.owner_user_id
      left join bridge_organizations o on o.id=r.owner_organization_id
      where r.status not in ('DECLINED','CLOSED')
      order by r.created_at asc limit 200
    `;
    return { requests: rows };
  });

export const decideDistributionInterestRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(decisionInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.internalRole || !reviewerRoles.has(actor.internalRole)) {
      throw new Error("Authorized Bridge Legal, Admin or Super Admin reviewer required");
    }
    const transitions = {
      START_REVIEW: ["SUBMITTED","UNDER_REVIEW","REVIEW_STARTED"],
      REQUEST_INFORMATION: ["UNDER_REVIEW","NEEDS_INFORMATION","INFORMATION_REQUESTED"],
      OPEN_DISCUSSION: ["UNDER_REVIEW","DISCUSSION","DISCUSSION_OPENED"],
      DECLINE: ["UNDER_REVIEW","DECLINED","DECLINED"],
      CLOSE: ["DISCUSSION","CLOSED","CLOSED"],
    } as const;
    const [fromStatus,toStatus,action] = transitions[data.decision];
    if (data.decision === "REQUEST_INFORMATION" && !data.ownerMessage?.trim()) {
      throw new Error("A message to the owner is required when requesting information");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; title_id: string; status: string }>`
        select id,title_id,status from bridge_distribution_interest_requests
        where id=${data.requestId}::uuid for update
      `;
      const request = rows[0];
      if (!request) throw new Error("Distribution request not found");
      if (request.status !== fromStatus) {
        throw new Error(`This action requires ${fromStatus}; current status is ${request.status}`);
      }
      await tx`
        update bridge_distribution_interest_requests
        set status=${toStatus},owner_message=${data.decision === "REQUEST_INFORMATION" ? data.ownerMessage?.trim() ?? null : null},
            reviewer_note=${data.reviewerNote?.trim() || null},reviewed_by=${actor.userId},
            reviewed_at=now(),updated_at=now()
        where id=${request.id}::uuid
      `;
      await tx`
        insert into bridge_distribution_interest_events
          (request_id,actor_user_id,action,from_status,to_status,note)
        values (${request.id}::uuid,${actor.userId},${action},${fromStatus},${toStatus},${data.reviewerNote?.trim() || data.ownerMessage?.trim() || null})
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution_interest.reviewed",
        entityType: "bridge_distribution_interest_request",
        entityId: request.id,
        metadata: { titleId: request.title_id, fromStatus, toStatus, decision: data.decision },
      },tx);
      return { decided: true as const, status: toStatus };
    });
  });
