import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { canOperateOnTitle } from "./rbac";
import { writeAudit } from "./audit";

const exploitationTypes = [
  "SVOD",
  "TVOD",
  "AVOD",
  "FREE_AD_SUPPORTED",
  "BROADCAST",
  "THEATRICAL",
  "INSTITUTIONAL",
  "OTHER",
] as const;

const requestSchema = z.object({
  titleId: z.string().trim().min(8).max(160),
  targetPlatform: z.string().trim().min(2).max(160),
  territories: z.array(z.string().trim().min(2).max(80)).min(1).max(20),
  languages: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
  exploitationTypes: z.array(z.enum(exploitationTypes)).min(1).max(10),
  ownerNotes: z.string().trim().max(2000).default(""),
});

const ownerResponseSchema = z.object({
  requestId: z.string().uuid(),
  response: z.string().trim().min(1).max(2000),
});

const decisionSchema = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["START_REVIEW", "REQUEST_INFORMATION", "OPEN_DISCUSSION", "DECLINE", "CLOSE"]),
  ownerMessage: z.string().trim().max(1200).optional(),
  reviewerNote: z.string().trim().max(2000).optional(),
});

type RequestRow = {
  id: string;
  title_id: string;
  title_name: string;
  target_platform: string;
  territories: string[];
  languages: string[];
  exploitation_types: string[];
  owner_notes: string;
  status: string;
  owner_message: string | null;
  owner_response: string | null;
  created_at: string | Date;
};

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

async function requireCreatorOrStudio(userId: string, aal?: "aal1" | "aal2") {
  const actor = await requireVerifiedActor(userId, aal);
  if (actor.internalRole || (actor.accountType !== "independent_creator" && actor.accountType !== "studio")) {
    throw new Error("Creator or Studio account required");
  }
  if (actor.accountType === "studio" && !actor.organizationId) {
    throw new Error("An active Studio organization membership is required");
  }
  return actor;
}

async function requireSuperAdmin(userId: string, aal?: "aal1" | "aal2") {
  const actor = await requireVerifiedActor(userId, aal);
  if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
  return actor;
}

export const submitDistributionInterestRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ data: requestSchema }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireCreatorOrStudio(context.userId, context.aal);
    const title = await loadTitle(data.data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "title.update_own")) {
      throw new Error("Authorized title access required");
    }
    if (title.ownerAccountType !== actor.accountType) {
      throw new Error("Title ownership scope does not match this account");
    }
    const organizationId = actor.accountType === "studio" ? actor.organizationId ?? null : null;
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; created_at: string | Date }>`
        insert into bridge_distribution_interest_requests (
          title_id, owner_user_id, owner_account_type, owner_organization_id,
          target_platform, territories, languages, exploitation_types, owner_notes, submitted_by
        ) values (
          ${title.id}, ${actor.userId}, ${actor.accountType}, ${organizationId}::uuid,
          ${data.data.targetPlatform}, ${data.data.territories}, ${data.data.languages},
          ${data.data.exploitationTypes}, ${data.data.ownerNotes}, ${actor.userId}
        )
        returning id::text, created_at
      `;
      const request = rows[0];
      if (!request) throw new Error("Distribution request was not created");
      await tx`
        insert into bridge_distribution_interest_events
          (request_id, actor_user_id, action, from_status, to_status, note)
        values (${request.id}::uuid, ${actor.userId}, 'SUBMITTED', null, 'SUBMITTED', null)
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution_interest.submit",
        entityType: "bridge_distribution_interest_request",
        entityId: request.id,
        metadata: { titleId: title.id, ownerAccountType: actor.accountType },
      }, tx);
      return request;
    });
    return { requestId: result.id, status: "SUBMITTED" as const, createdAt: iso(result.created_at) };
  });

export const listMyDistributionInterestRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireCreatorOrStudio(context.userId, context.aal);
    const sql = await getSql();
    const rows = await sql<RequestRow>`
      select r.id::text as id, r.title_id, t.name as title_name, r.target_platform,
        r.territories, r.languages, r.exploitation_types, r.owner_notes, r.status,
        r.owner_message, r.owner_response, r.created_at
      from bridge_distribution_interest_requests r
      join bridge_titles t on t.id = r.title_id
      where (r.owner_user_id = ${actor.userId} and r.owner_account_type = ${actor.accountType})
        or (
          ${actor.accountType} = 'studio'
          and r.owner_account_type = 'studio'
          and r.owner_organization_id = ${actor.organizationId ?? null}::uuid
        )
      order by r.created_at desc
      limit 100
    `;
    return {
      requests: rows.map((row) => ({
        id: row.id,
        title_id: row.title_id,
        title_name: row.title_name,
        target_platform: row.target_platform,
        territories: row.territories,
        languages: row.languages,
        exploitation_types: row.exploitation_types,
        owner_notes: row.owner_notes,
        status: row.status,
        owner_message: row.owner_message,
        owner_response: row.owner_response,
        created_at: iso(row.created_at),
      })),
    };
  });

export const respondToDistributionInterestRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ data: ownerResponseSchema }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireCreatorOrStudio(context.userId, context.aal);
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null }>`
        select id::text, status, owner_user_id, owner_account_type, owner_organization_id::text
        from bridge_distribution_interest_requests
        where id = ${data.data.requestId}::uuid
        for update
      `;
      const request = rows[0];
      const inScope = request && (
        (request.owner_user_id === actor.userId && request.owner_account_type === actor.accountType) ||
        (actor.accountType === "studio" && actor.organizationId &&
          request.owner_organization_id === actor.organizationId)
      );
      if (!request || !inScope || request.status !== "NEEDS_INFORMATION") {
        throw new Error("Request not found or no owner response is currently required");
      }
      await tx`
        update bridge_distribution_interest_requests
        set owner_response = ${data.data.response}, status = 'UNDER_REVIEW', updated_at = now()
        where id = ${request.id}::uuid
      `;
      await tx`
        insert into bridge_distribution_interest_events
          (request_id, actor_user_id, action, from_status, to_status, note)
        values (${request.id}::uuid, ${actor.userId}, 'OWNER_INFORMATION_PROVIDED',
          'NEEDS_INFORMATION', 'UNDER_REVIEW', null)
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution_interest.owner_response",
        entityType: "bridge_distribution_interest_request",
        entityId: request.id,
      }, tx);
      return { id: request.id };
    });
    return { requestId: result.id, status: "UNDER_REVIEW" as const };
  });

export const listDistributionInterestReviewQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    await requireSuperAdmin(context.userId, context.aal);
    const sql = await getSql();
    const rows = await sql<RequestRow & {
      owner_name: string | null;
      owner_email: string | null;
      organization_name: string | null;
      owner_response: string | null;
    }>`
      select r.id::text as id, r.title_id, t.name as title_name,
        r.target_platform, r.territories, r.languages, r.exploitation_types,
        r.owner_notes, r.status, r.owner_message, r.owner_response, r.created_at,
        p.display_name as owner_name, p.email as owner_email, o.name as organization_name
      from bridge_distribution_interest_requests r
      join bridge_titles t on t.id = r.title_id
      join bridge_profiles p on p.user_id = r.owner_user_id
      left join bridge_organizations o on o.id = r.owner_organization_id
      where r.status in ('SUBMITTED','UNDER_REVIEW','NEEDS_INFORMATION','DISCUSSION')
      order by r.created_at asc
      limit 200
    `;
    return {
      requests: rows.map((row) => ({
        id: row.id,
        title_id: row.title_id,
        title_name: row.title_name,
        target_platform: row.target_platform,
        territories: row.territories,
        languages: row.languages,
        exploitation_types: row.exploitation_types,
        owner_notes: row.owner_notes,
        status: row.status,
        owner_message: row.owner_message,
        owner_response: row.owner_response,
        created_at: iso(row.created_at),
        owner_name: row.owner_name,
        owner_email: row.owner_email,
        organization_name: row.organization_name,
      })),
    };
  });

export const decideDistributionInterestRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ data: decisionSchema }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireSuperAdmin(context.userId, context.aal);
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string }>`
        select id::text, status
        from bridge_distribution_interest_requests
        where id = ${data.data.requestId}::uuid
        for update
      `;
      const request = rows[0];
      if (!request) throw new Error("Distribution request not found");
      const transitions = {
        START_REVIEW: { from: "SUBMITTED", to: "UNDER_REVIEW", action: "REVIEW_STARTED" },
        REQUEST_INFORMATION: { from: "UNDER_REVIEW", to: "NEEDS_INFORMATION", action: "INFORMATION_REQUESTED" },
        OPEN_DISCUSSION: { from: "UNDER_REVIEW", to: "DISCUSSION", action: "DISCUSSION_OPENED" },
        DECLINE: { from: ["SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION", "DISCUSSION"], to: "DECLINED", action: "DECLINED" },
        CLOSE: { from: ["DISCUSSION", "DECLINED"], to: "CLOSED", action: "CLOSED" },
      } as const;
      const transition = transitions[data.data.decision];
      const allowedFrom = Array.isArray(transition.from) ? transition.from : [transition.from];
      if (!allowedFrom.includes(request.status as never)) {
        throw new Error("This decision is not valid for the current request status");
      }
      if (data.data.decision === "REQUEST_INFORMATION" && !data.data.ownerMessage?.trim()) {
        throw new Error("A message to the owner is required");
      }
      await tx`
        update bridge_distribution_interest_requests
        set status = ${transition.to},
            owner_message = coalesce(${data.data.ownerMessage ?? null}, owner_message),
            reviewer_note = coalesce(${data.data.reviewerNote ?? null}, reviewer_note),
            reviewed_by = ${actor.userId},
            reviewed_at = now(),
            updated_at = now()
        where id = ${request.id}::uuid
      `;
      await tx`
        insert into bridge_distribution_interest_events
          (request_id, actor_user_id, action, from_status, to_status, note)
        values (
          ${request.id}::uuid, ${actor.userId}, ${transition.action},
          ${request.status}, ${transition.to}, ${data.data.reviewerNote ?? null}
        )
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution_interest.review_decision",
        entityType: "bridge_distribution_interest_request",
        entityId: request.id,
        metadata: { decision: data.data.decision, from: request.status, to: transition.to },
      }, tx);
      return { id: request.id, status: transition.to };
    });
    return { requestId: result.id, status: result.status };
  });
