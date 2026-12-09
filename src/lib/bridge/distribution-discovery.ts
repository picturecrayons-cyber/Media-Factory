import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { assertPermission, canOperateOnTitle } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";
import { canTransitionDistributionDiscovery, type DistributionDiscoveryStatus } from "./distribution-discovery-policy";

const listSchema = z.array(z.string().trim().min(2).max(80)).min(1).max(20);
const createSchema = z.object({
  titleId: z.string().min(8).max(128),
  targetPlatform: z.string().trim().min(2).max(160),
  territories: listSchema,
  languages: listSchema,
  exploitationTypes: z.array(z.string().trim().min(2).max(80)).min(1).max(10),
  ownerNotes: z.string().trim().max(2000).default(""),
}).strict().superRefine((value, ctx) => {
  for (const [field, values] of [
    ["territories", value.territories],
    ["languages", value.languages],
    ["exploitationTypes", value.exploitationTypes],
  ] as const) {
    if (new Set(values.map((entry) => entry.toLowerCase())).size !== values.length) {
      ctx.addIssue({ code: "custom", path: [field], message: "Remove duplicate values." });
    }
  }
});

const updateSchema = z.object({
  requestId: z.string().uuid(),
  expectedStatus: z.enum(["SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION", "DISCUSSION", "DECLINED", "CLOSED"]),
  status: z.enum(["SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION", "DISCUSSION", "DECLINED", "CLOSED"]),
  ownerResponse: z.string().trim().max(2000).optional(),
  reviewerNote: z.string().trim().max(2000).optional(),
}).strict();

async function requireOwnerActor(userId: string) {
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
    throw new Error("Creator or Studio account required");
  }
  if (actor.accountType === "studio" && !actor.organizationId) {
    throw new Error("An active Studio organization membership is required");
  }
  assertPermission(actor, "title.update_own");
  return actor;
}

export const listMyDistributionTitles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireOwnerActor(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string; name: string; status: string; language: string;
    }>`
      select t.id, t.name, t.status, t.language
      from public.bridge_titles t
      where t.submission_type = 'finished_film'
        and (
          t.owner_user_id = ${actor.userId}
          or (
            ${actor.accountType} = 'studio'
            and t.owner_account_type = 'studio'
            and t.owner_organization_id = ${actor.organizationId ?? null}::uuid
            and exists (
              select 1 from public.bridge_organization_memberships m
              where m.organization_id = t.owner_organization_id
                and m.user_id = ${actor.userId}
                and m.status = 'active'
            )
          )
        )
      order by t.updated_at desc
      limit 200
    `;
    return { titles: JSON.parse(JSON.stringify(rows)) };
  });

export const createDistributionInterestRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireOwnerActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "title.update_own")) {
      throw new Error("You can request distributor discovery only for a title you are authorized to manage");
    }

    const sql = await getSql();
    const submission = await sql<{ submission_type: string }>`
      select submission_type from public.bridge_titles where id = ${title.id} limit 1
    `;
    if (submission[0]?.submission_type !== "finished_film") {
      throw new Error("Distributor discovery is available only for Finished Film submissions. Story / Concept uses its separate curation workflow.");
    }

    const requestId = randomUUID();
    await sql.transaction(async (tx) => {
      await tx`
        insert into public.bridge_distribution_interest_requests (
          id, title_id, owner_user_id, owner_account_type, owner_organization_id,
          target_platform, territories, languages, exploitation_types, owner_notes,
          status, submitted_by
        ) values (
          ${requestId}::uuid, ${title.id}, ${actor.userId}, ${actor.accountType},
          ${actor.accountType === "studio" ? actor.organizationId : null}::uuid,
          ${data.targetPlatform}, ${data.territories}::text[], ${data.languages}::text[],
          ${data.exploitationTypes}::text[], ${data.ownerNotes}, 'SUBMITTED', ${actor.userId}
        )
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution.discovery.submitted",
        entityType: "bridge_distribution_interest_request",
        entityId: requestId,
        metadata: {
          titleId: title.id,
          targetPlatform: data.targetPlatform,
          territories: data.territories,
          languages: data.languages,
          exploitationTypes: data.exploitationTypes,
        },
      }, tx);
    });
    return { requestId, status: "SUBMITTED" as const, rightsGranted: false, publicationChanged: false };
  });

export const listMyDistributionInterestRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireOwnerActor(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; target_platform: string;
      territories: string[]; languages: string[]; exploitation_types: string[];
      status: DistributionDiscoveryStatus; owner_response: string | null; created_at: string | Date;
      updated_at: string | Date;
    }>`
      select r.id::text, r.title_id, t.name as title_name, r.target_platform,
        r.territories, r.languages, r.exploitation_types, r.status, r.owner_response,
        r.created_at, r.updated_at
      from public.bridge_distribution_interest_requests r
      join public.bridge_titles t on t.id = r.title_id
      where r.owner_user_id = ${actor.userId}
        or (${actor.accountType} = 'studio' and r.owner_organization_id = ${actor.organizationId ?? null}::uuid)
      order by r.created_at desc
      limit 100
    `;
    return { requests: JSON.parse(JSON.stringify(rows)) };
  });

export const listDistributionInterestQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.negotiate");
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; owner_user_id: string;
      owner_name: string; owner_email: string; owner_account_type: string;
      target_platform: string; territories: string[]; languages: string[];
      exploitation_types: string[]; owner_notes: string; status: DistributionDiscoveryStatus;
      owner_response: string | null; reviewer_note: string | null; created_at: string | Date;
    }>`
      select r.id::text, r.title_id, t.name as title_name, r.owner_user_id,
        coalesce(p.display_name, p.organization_name, 'Owner') as owner_name,
        p.email as owner_email, r.owner_account_type, r.target_platform,
        r.territories, r.languages, r.exploitation_types, r.owner_notes,
        r.status, r.owner_response, r.reviewer_note, r.created_at
      from public.bridge_distribution_interest_requests r
      join public.bridge_titles t on t.id = r.title_id
      join public.bridge_profiles p on p.user_id = r.owner_user_id
      order by case r.status when 'SUBMITTED' then 0 when 'UNDER_REVIEW' then 1
        when 'NEEDS_INFORMATION' then 2 when 'DISCUSSION' then 3 else 4 end,
        r.created_at asc
      limit 300
    `;
    return { requests: JSON.parse(JSON.stringify(rows)) };
  });

export const updateDistributionInterestRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.negotiate");
    if (!canTransitionDistributionDiscovery(data.expectedStatus, data.status)) {
      throw new Error("Invalid Distributor Discovery review transition.");
    }
    if (data.status === "NEEDS_INFORMATION" && !data.ownerResponse?.trim()) {
      throw new Error("Add an owner-facing information request before selecting Needs Information.");
    }

    const sql = await getSql();
    const updated = await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: DistributionDiscoveryStatus; title_id: string }>`
        select id::text, status, title_id
        from public.bridge_distribution_interest_requests
        where id = ${data.requestId}::uuid
        for update
      `;
      const prior = rows[0];
      if (!prior || prior.status !== data.expectedStatus) {
        throw new Error("Discovery request changed. Refresh the queue before retrying.");
      }
      const result = await tx<{ id: string; status: DistributionDiscoveryStatus }>`
        update public.bridge_distribution_interest_requests
        set status = ${data.status},
            owner_response = coalesce(${data.ownerResponse ?? null}, owner_response),
            reviewer_note = coalesce(${data.reviewerNote ?? null}, reviewer_note),
            reviewed_by = ${actor.userId},
            reviewed_at = now(),
            updated_at = now()
        where id = ${data.requestId}::uuid and status = ${data.expectedStatus}
        returning id::text, status
      `;
      if (!result[0]) throw new Error("Discovery request update lost a concurrent status race.");
      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution.discovery." + data.status.toLowerCase(),
        entityType: "bridge_distribution_interest_request",
        entityId: data.requestId,
        metadata: { titleId: prior.title_id, from: data.expectedStatus, to: data.status },
      }, tx);
      return result[0];
    });
    return { request: updated, rightsGranted: false, publicationChanged: false };
  });
