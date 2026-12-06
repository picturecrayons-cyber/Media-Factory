import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { assertAal2BearerToken } from "@/lib/auth/assurance";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { writeAudit } from "./audit";

const requestInput = z.object({
  titleId: z.string().trim().min(8).max(128),
  idempotencyKey: z.string().trim().min(8).max(80),
  note: z.string().trim().max(2000).optional(),
});

const decisionInput = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["APPROVED", "DECLINED"]),
  reviewNote: z.string().trim().max(2000).optional(),
  expiresAt: z.string().datetime().optional(),
});

async function requireBuyer(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.accountType !== "buyer" || actor.internalRole !== null) {
    throw new Error("A verified Buyer account is required");
  }
  assertPermission(actor, "title.read_catalog");
  return actor;
}

async function requireSuperAdmin(userId: string, bearerToken?: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
  assertAal2BearerToken(bearerToken);
  return actor;
}

export const createBuyerScreeningRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(requestInput)
  .handler(async ({ context, data }) => {
    const actor = await requireBuyer(context.userId);
    const sql = await getSql();

    const memberships = await sql<{ organization_id: string }>`
      select o.id::text as organization_id
      from bridge_profiles p
      join bridge_organizations o
        on o.id = p.organization_id
       and o.status = 'active'
       and o.organization_type = 'buyer'
      join bridge_organization_memberships m
        on m.organization_id = o.id
       and m.user_id = p.user_id
       and m.status = 'active'
       and m.membership_role in ('owner', 'admin', 'member')
      where p.user_id = ${actor.userId}
        and p.account_type = 'buyer'
        and p.email_verified = true
      limit 1
    `;
    const organizationId = memberships[0]?.organization_id;
    if (!organizationId) {
      throw new Error("Complete Buyer organisation onboarding before requesting a screening");
    }

    const titles = await sql<{ id: string }>`
      select t.id
      from bridge_titles t
      where t.id = ${data.titleId}
        and t.status in ('LIVE_FOR_BUYERS', 'IN_NEGOTIATION', 'LICENSED', 'DELIVERED')
        and coalesce(to_jsonb(t)->>'record_classification', 'UNCLASSIFIED') <> 'TEST'
        and public.bridge_title_buyer_visibility(t.id) is true
      limit 1
    `;
    if (!titles[0]) throw new Error("This title is not currently available for Buyer screening requests");

    const existingPending = await sql<{ id: string; status: string }>`
      select id::text as id, status
      from bridge_buyer_screening_requests
      where buyer_user_id = ${actor.userId}
        and title_id = ${data.titleId}
        and status = 'REQUESTED'
      limit 1
    `;
    if (existingPending[0]) {
      return { requestId: existingPending[0].id, status: existingPending[0].status, duplicate: true };
    }

    const inserted = await sql<{ id: string; status: string }>`
      insert into bridge_buyer_screening_requests (
        buyer_user_id, buyer_organization_id, title_id, request_note, idempotency_key
      ) values (
        ${actor.userId}, ${organizationId}::uuid, ${data.titleId}, ${data.note ?? null}, ${data.idempotencyKey}
      )
      on conflict do nothing
      returning id::text as id, status
    `;
    let request = inserted[0];
    if (!request) {
      const retry = await sql<{ id: string; status: string; title_id: string }>`
        select id::text as id, status, title_id
        from bridge_buyer_screening_requests
        where buyer_user_id = ${actor.userId}
          and (idempotency_key = ${data.idempotencyKey} or (title_id = ${data.titleId} and status = 'REQUESTED'))
        order by requested_at desc
        limit 1
      `;
      if (!retry[0] || retry[0].title_id !== data.titleId) {
        throw new Error("Screening request could not be safely retried");
      }
      request = retry[0];
      return { requestId: request.id, status: request.status, duplicate: true };
    }

    await writeAudit({
      actorUserId: actor.userId,
      action: "buyer.screening_requested",
      entityType: "bridge_buyer_screening_request",
      entityId: request.id,
      metadata: { titleId: data.titleId, organizationId },
    }, sql);

    return { requestId: request.id, status: request.status, duplicate: false };
  });

export const listOwnBuyerScreeningRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireBuyer(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      status: string;
      request_note: string | null;
      requested_at: string | Date;
      review_note: string | null;
      reviewed_at: string | Date | null;
      expires_at: string | Date | null;
    }>`
      select r.id::text as id, r.title_id, t.name as title_name, r.status,
             r.request_note, r.requested_at, r.review_note, r.reviewed_at, r.expires_at
      from bridge_buyer_screening_requests r
      join bridge_titles t on t.id = r.title_id
      where r.buyer_user_id = ${actor.userId}
      order by r.requested_at desc, r.id
      limit 100
    `;
    return {
      requests: rows.map((row) => ({
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        status: row.status,
        note: row.request_note,
        requestedAt: new Date(row.requested_at).toISOString(),
        reviewNote: row.review_note,
        reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
        expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
      })),
      authority: "CRAYONS_BRIDGE",
    };
  });

export const listBuyerScreeningRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ status: z.enum(["REQUESTED", "APPROVED", "DECLINED", "CANCELLED", "EXPIRED"]).optional() }))
  .handler(async ({ context, data }) => {
    await requireSuperAdmin(context.userId, context.bearerToken);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      buyer_user_id: string;
      buyer_email: string;
      buyer_name: string;
      organization_name: string;
      status: string;
      request_note: string | null;
      requested_at: string | Date;
      review_note: string | null;
      reviewed_at: string | Date | null;
      expires_at: string | Date | null;
    }>`
      select r.id::text as id, r.title_id, t.name as title_name,
             r.buyer_user_id, p.email as buyer_email, p.display_name as buyer_name,
             o.legal_name as organization_name, r.status, r.request_note,
             r.requested_at, r.review_note, r.reviewed_at, r.expires_at
      from bridge_buyer_screening_requests r
      join bridge_titles t on t.id = r.title_id
      join bridge_profiles p on p.user_id = r.buyer_user_id
      join bridge_organizations o on o.id = r.buyer_organization_id
      where (${data.status ?? null}::text is null or r.status = ${data.status ?? null})
      order by case r.status when 'REQUESTED' then 0 else 1 end, r.requested_at desc, r.id
      limit 200
    `;
    return {
      requests: rows.map((row) => ({
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        buyerUserId: row.buyer_user_id,
        buyerEmail: row.buyer_email,
        buyerName: row.buyer_name,
        organizationName: row.organization_name,
        status: row.status,
        note: row.request_note,
        requestedAt: new Date(row.requested_at).toISOString(),
        reviewNote: row.review_note,
        reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
        expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
      })),
      authority: "CRAYONS_BRIDGE",
    };
  });

export const decideBuyerScreeningRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(decisionInput)
  .handler(async ({ context, data }) => {
    const actor = await requireSuperAdmin(context.userId, context.bearerToken);
    if (data.decision === "DECLINED" && !data.reviewNote?.trim()) {
      throw new Error("Add a review reason before declining a screening request");
    }
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; title_id: string; status: string }>`
        select id::text as id, title_id, status
        from bridge_buyer_screening_requests
        where id = ${data.requestId}::uuid
        for update
      `;
      const request = rows[0];
      if (!request) throw new Error("Screening request not found");
      if (request.status !== "REQUESTED") throw new Error("Only pending screening requests can be decided");

      if (data.decision === "APPROVED") {
        const visible = await tx<{ publishable: boolean }>`
          select public.bridge_title_buyer_visibility(${request.title_id}) as publishable
        `;
        if (!visible[0]?.publishable) {
          throw new Error("Title buyer-publication gates are no longer satisfied; request remains on hold");
        }
      }

      const updated = await tx<{ id: string; status: string }>`
        update bridge_buyer_screening_requests
        set status = ${data.decision},
            reviewed_by = ${actor.userId},
            reviewed_at = now(),
            review_note = ${data.reviewNote ?? null},
            expires_at = ${data.expiresAt ?? null},
            updated_at = now()
        where id = ${request.id}::uuid
          and status = 'REQUESTED'
        returning id::text as id, status
      `;
      if (!updated[0]) throw new Error("Screening request changed; refresh before retrying");
      await writeAudit({
        actorUserId: actor.userId,
        action: data.decision === "APPROVED" ? "buyer.screening_approved" : "buyer.screening_declined",
        entityType: "bridge_buyer_screening_request",
        entityId: request.id,
        metadata: { titleId: request.title_id, expiresAt: data.expiresAt ?? null },
      }, tx);
      return updated[0];
    });
    return { requestId: result.id, status: result.status };
  });
