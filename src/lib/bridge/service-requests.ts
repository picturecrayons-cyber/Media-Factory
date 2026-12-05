import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { canOperateOnTitle } from "./rbac";
import { writeAudit } from "./audit";

const requestSchema = z.object({
  titleId: z.string().trim().min(8).max(160),
  category: z.string().trim().min(2).max(100),
  description: z.string().trim().min(10).max(4000),
  documentIds: z.array(z.string().min(16).max(64)).max(30).default([]),
});
const quoteSchema = z.object({
  requestId: z.string().uuid(),
  serviceCode: z.string().trim().min(2).max(80),
  description: z.string().trim().min(2).max(240),
  subtotalPaise: z.number().int().positive().max(1000000000),
});
const transitionSchema = z.object({
  requestId: z.string().uuid(),
  toStatus: z.enum(["UNDER_REVIEW","ASSIGNED","IN_PROGRESS","REVIEW","COMPLETED","CANCELLED"]),
  provider: z.string().trim().min(2).max(160).optional(),
  deliveryEvidenceUrl: z.string().url().refine((value) => value.startsWith("https://")).optional(),
  note: z.string().trim().max(2000).optional(),
});

async function requireCreatorStudio(userId: string, aal?: "aal1" | "aal2") {
  const actor = await requireVerifiedActor(userId, aal);
  if (actor.internalRole || !["independent_creator","studio"].includes(actor.accountType)) {
    throw new Error("Creator or Studio account required");
  }
  if (actor.accountType === "studio") {
    if (!actor.organizationId) throw new Error("Active Studio organization membership required");
    const sql = await getSql();
    const membership = await sql<{ active: boolean }>`
      select exists (
        select 1 from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid
          and user_id=${actor.userId} and status='active'
      ) as active
    `;
    if (!membership[0]?.active) throw new Error("Active Studio membership required");
  }
  return actor;
}

async function requireSuperAdmin(userId: string, aal?: "aal1" | "aal2") {
  const actor = await requireVerifiedActor(userId, aal);
  if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
  return actor;
}

function iso(value: string | Date | null | undefined) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

async function assertRequestOwner(actor: Awaited<ReturnType<typeof requireCreatorStudio>>, request: {
  requester_user_id: string; requester_account_type: string; organization_id: string | null;
}) {
  if (request.requester_account_type !== actor.accountType) return false;
  if (actor.accountType === "independent_creator") return request.requester_user_id === actor.userId;
  return !!actor.organizationId && request.organization_id === actor.organizationId;
}

export const createBridgeServiceRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ data: requestSchema }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireCreatorStudio(context.userId, context.aal);
    const title = await loadTitle(data.data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "title.update_own")) {
      throw new Error("Authorized finished-film title access required");
    }
    if (title.ownerAccountType !== actor.accountType) throw new Error("Title ownership scope does not match this account");
    if (actor.accountType === "independent_creator" && title.ownerUserId !== actor.userId) {
      throw new Error("Only the title owner can request services");
    }
    if (actor.accountType === "studio" && (!actor.organizationId || title.ownerOrganizationId !== actor.organizationId)) {
      throw new Error("The title must belong to your active Studio organization");
    }

    const sql = await getSql();
    const documentIds = [...new Set(data.data.documentIds)];
    if (documentIds.length) {
      const docs = await sql<{ id: string }>`
        select id from bridge_creator_documents
        where id=any(${documentIds}::text[]) and status='VERIFIED'
          and owner_account_type=${actor.accountType}
          and (
            (owner_account_type='independent_creator' and owner_user_id=${actor.userId})
            or (owner_account_type='studio' and owner_organization_id=${actor.organizationId ?? null}::uuid)
          )
      `;
      if (docs.length !== documentIds.length) throw new Error("Every attachment must be a verified document owned by this account or Studio");
    }

    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; created_at: string | Date }>`
        insert into bridge_service_requests
          (requester_user_id,requester_account_type,organization_id,title_id,category,description,attachment_document_ids)
        values (
          ${actor.userId},${actor.accountType},${actor.accountType === "studio" ? actor.organizationId : null}::uuid,
          ${title.id},${data.data.category},${data.data.description},${documentIds}
        )
        returning id::text,created_at
      `;
      const request = rows[0];
      if (!request) throw new Error("Service request was not created");
      await tx`
        insert into bridge_service_request_events(request_id,from_status,to_status,actor_user_id,note)
        values (${request.id}::uuid,null,'SUBMITTED',${actor.userId},'Service request submitted')
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "service.request_submitted",
        entityType: "bridge_service_request",
        entityId: request.id,
        metadata: { titleId: title.id, category: data.data.category, attachmentCount: documentIds.length },
      }, tx);
      return request;
    });
    return { requestId: result.id, status: "SUBMITTED" as const, createdAt: iso(result.created_at) };
  });

export const listMyBridgeServiceRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireCreatorStudio(context.userId, context.aal);
    const sql = await getSql();
    const rows = await sql<{
      id: string; category: string; description: string; status: string; assigned_provider: string | null;
      delivery_evidence_url: string | null; title_name: string; quote_id: string | null;
      quote_number: string | null; quote_status: string | null; subtotal_paise: number | null;
      tax_paise: number | null; total_paise: number | null; order_id: string | null;
      order_status: string | null; invoice_number: string | null; invoice_status: string | null;
      created_at: string | Date;
    }>`
      select r.id::text,r.category,r.description,r.status,r.assigned_provider,r.delivery_evidence_url,
        t.name as title_name,q.id::text as quote_id,q.quote_number,q.status as quote_status,
        q.subtotal_paise,q.tax_paise,q.total_paise,o.id::text as order_id,o.status as order_status,
        i.invoice_number,i.status as invoice_status,r.created_at
      from bridge_service_requests r
      join bridge_titles t on t.id=r.title_id
      left join bridge_service_quotes q on q.id=r.quote_id
      left join bridge_service_orders o on o.id=coalesce(r.order_id,(select so.id from bridge_service_orders so where so.quote_id=r.quote_id limit 1))
      left join bridge_service_invoices i on i.order_id=o.id
      where (
        (r.requester_account_type='independent_creator' and r.requester_user_id=${actor.userId} and ${actor.accountType}='independent_creator')
        or (r.requester_account_type='studio' and r.organization_id=${actor.organizationId ?? null}::uuid and ${actor.accountType}='studio')
      )
      order by r.created_at desc limit 100
    `;
    const ids = rows.map((row) => row.id);
    const events = ids.length ? await sql<{
      id: string; request_id: string; to_status: string; note: string | null; created_at: string | Date;
    }>`
      select id::text,request_id::text,to_status,note,created_at
      from bridge_service_request_events where request_id=any(${ids}::uuid[])
      order by created_at asc
    ` : [];
    const notifications = ids.length ? await sql<{
      id: string; title: string; message: string; read_at: string | Date | null; created_at: string | Date;
    }>`
      select n.id::text,n.title,n.message,n.read_at,n.created_at
      from bridge_service_request_notifications n
      where n.request_id=any(${ids}::uuid[])
        and (n.recipient_user_id=${actor.userId}
          or (n.organization_id=${actor.organizationId ?? null}::uuid and ${actor.accountType}='studio'))
      order by n.created_at desc limit 100
    ` : [];
    return {
      requests: rows.map((row) => ({
        id: row.id, category: row.category, description: row.description, status: row.status,
        titleName: row.title_name, assignedProvider: row.assigned_provider,
        deliveryEvidenceUrl: row.delivery_evidence_url,
        quote: row.quote_id ? {
          id: row.quote_id, number: row.quote_number, status: row.quote_status,
          subtotalPaise: Number(row.subtotal_paise ?? 0), taxPaise: Number(row.tax_paise ?? 0),
          totalPaise: Number(row.total_paise ?? 0),
        } : null,
        order: row.order_id ? { id: row.order_id, status: row.order_status } : null,
        invoice: row.invoice_number ? { number: row.invoice_number, status: row.invoice_status } : null,
        events: events.filter((event) => event.request_id === row.id).map((event) => ({
          id: event.id, toStatus: event.to_status, note: event.note, createdAt: iso(event.created_at),
        })),
        createdAt: iso(row.created_at),
      })),
      notifications: notifications.map((item) => ({
        id: item.id, title: item.title, message: item.message,
        readAt: iso(item.read_at), createdAt: iso(item.created_at),
      })),
    };
  });

export const markBridgeServiceNotificationRead = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ data: z.object({ notificationId: z.string().uuid() }) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireCreatorStudio(context.userId, context.aal);
    const sql = await getSql();
    const rows = await sql<{ id: string }>`
      update bridge_service_request_notifications n
      set read_at=coalesce(n.read_at,now())
      where n.id=${data.data.notificationId}::uuid
        and (
          n.recipient_user_id=${actor.userId}
          or (n.organization_id=${actor.organizationId ?? null}::uuid and ${actor.accountType}='studio')
        )
      returning n.id::text as id
    `;
    if (!rows[0]) throw new Error("Notification not found");
    return { id: rows[0].id, read: true as const };
  });

export const listBridgeServiceRequestQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    await requireSuperAdmin(context.userId, context.aal);
    const sql = await getSql();
    const rows = await sql<{
      id: string; requester_user_id: string; requester_account_type: string; category: string;
      description: string; status: string; attachment_document_ids: string[]; title_name: string;
      created_at: string | Date; quote_id: string | null; quote_number: string | null;
      quote_status: string | null; subtotal_paise: number | null; tax_paise: number | null;
      total_paise: number | null; order_id: string | null; order_status: string | null;
      assigned_provider: string | null; delivery_evidence_url: string | null;
    }>`
      select r.id::text,r.requester_user_id,r.requester_account_type,r.category,r.description,r.status,
        r.attachment_document_ids,t.name as title_name,r.created_at,q.id::text as quote_id,
        q.quote_number,q.status as quote_status,q.subtotal_paise,q.tax_paise,q.total_paise,
        o.id::text as order_id,o.status as order_status,r.assigned_provider,r.delivery_evidence_url
      from bridge_service_requests r
      join bridge_titles t on t.id=r.title_id
      left join bridge_service_quotes q on q.id=r.quote_id
      left join bridge_service_orders o on o.id=coalesce(r.order_id,(select so.id from bridge_service_orders so where so.quote_id=r.quote_id limit 1))
      order by r.created_at asc limit 200
    `;
    const ids = rows.map((row) => row.id);
    const events = ids.length ? await sql<{
      id: string; request_id: string; to_status: string; note: string | null; created_at: string | Date;
    }>`
      select id::text,request_id::text,to_status,note,created_at
      from bridge_service_request_events where request_id=any(${ids}::uuid[])
      order by created_at asc
    ` : [];
    const serviceOptions = await sql<{ code: string; name: string }>`
      select code,name from bridge_service_catalog
      where active=true and customer_visible=true
      order by category,name limit 200
    `;
    return {
      requests: rows.map((row) => ({
        id: row.id, requesterUserId: row.requester_user_id,
        requesterAccountType: row.requester_account_type, category: row.category,
        description: row.description, status: row.status, titleName: row.title_name,
        attachmentDocumentIds: row.attachment_document_ids ?? [],
        createdAt: iso(row.created_at), assignedProvider: row.assigned_provider,
        deliveryEvidenceUrl: row.delivery_evidence_url,
        quote: row.quote_id ? {
          id: row.quote_id, number: row.quote_number, status: row.quote_status,
          subtotalPaise: Number(row.subtotal_paise ?? 0), taxPaise: Number(row.tax_paise ?? 0),
          totalPaise: Number(row.total_paise ?? 0),
        } : null,
        order: row.order_id ? { id: row.order_id, status: row.order_status } : null,
        events: events.filter((event) => event.request_id === row.id).map((event) => ({
          id: event.id, toStatus: event.to_status, note: event.note, createdAt: iso(event.created_at),
        })),
      })),
      serviceOptions,
    };
  });

export const createBridgeServiceRequestQuote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ data: quoteSchema }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireSuperAdmin(context.userId, context.aal);
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const requests = await tx<{
        id: string; title_id: string; status: string; requester_user_id: string;
      }>`
        select id::text,title_id,status,requester_user_id
        from bridge_service_requests where id=${data.data.requestId}::uuid for update
      `;
      const request = requests[0];
      if (!request || request.status !== "UNDER_REVIEW") throw new Error("Only an under-review request can be quoted");
      const catalog = await tx<{
        code: string; name: string; classification: string; pricing_method: string; unit_label: string;
      }>`
        select code,name,classification,pricing_method,unit_label
        from bridge_service_catalog where code=${data.data.serviceCode} and active=true and customer_visible=true
        limit 1
      `;
      const service = catalog[0];
      if (!service) throw new Error("Select an active customer-visible service");
      const taxes = await tx<{ id: string; rate_percent: number }>`
        select id::text,rate_percent from bridge_tax_rates
        where active=true and currency='INR' and effective_from<=now()
          and (effective_to is null or effective_to>now())
        order by effective_from desc limit 1
      `;
      const tax = taxes[0];
      if (!tax) throw new Error("Finance tax configuration is required before quoting");
      const subtotal = data.data.subtotalPaise;
      const taxPaise = Math.round(subtotal * Number(tax.rate_percent) / 100);
      const total = subtotal + taxPaise;
      const quoteNumber = "CRS-" + new Date().toISOString().slice(0,10).replaceAll("-","") + "-" + randomBytes(4).toString("hex").toUpperCase();
      const quotes = await tx<{ id: string }>`
        insert into bridge_service_quotes
          (quote_number,user_id,title_id,status,selected_destinations,detected_assets,required_work,
           pricing_snapshot,subtotal_paise,tax_paise,total_paise,currency,expires_at)
        values (
          ${quoteNumber},${request.requester_user_id},${request.title_id},'QUOTED',
          '[]'::jsonb,'[]'::jsonb,
          ${JSON.stringify([{ serviceCode: service.code, description: data.data.description }])}::jsonb,
          ${JSON.stringify({ source: "SUPER_ADMIN_SERVICE_REQUEST", taxRateId: tax.id, taxRatePercent: Number(tax.rate_percent), serviceCode: service.code })}::jsonb,
          ${subtotal},${taxPaise},${total},'INR',now()+interval '14 days'
        ) returning id::text as id
      `;
      const quote = quotes[0];
      if (!quote) throw new Error("Quote could not be created");
      await tx`
        insert into bridge_service_quote_lines
          (quote_id,service_code,rate_id,classification,pricing_method,unit_label,quantity,
           unit_price_paise,line_total_paise,evidence)
        values (
          ${quote.id}::uuid,${service.code},null,${service.classification},
          ${service.pricing_method},${service.unit_label},1,${subtotal},${subtotal},
          ${JSON.stringify({ source: "SUPER_ADMIN_SERVICE_REQUEST", description: data.data.description })}::jsonb
        )
      `;
      await tx`
        update bridge_service_requests set quote_id=${quote.id}::uuid,status='QUOTE_READY',updated_at=now()
        where id=${request.id}::uuid and status='UNDER_REVIEW'
      `;
      await tx`
        insert into bridge_service_request_events(request_id,from_status,to_status,actor_user_id,note,metadata)
        values (${request.id}::uuid,'UNDER_REVIEW','QUOTE_READY',${actor.userId},'Service quote issued',${JSON.stringify({ quoteId: quote.id, quoteNumber })}::jsonb)
      `;
      await tx`
        insert into bridge_service_request_notifications(request_id,recipient_user_id,title,message)
        values (${request.id}::uuid,${request.requester_user_id},'Service quote ready','Your service request quote is ready for review.')
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "service.request_quote_created",
        entityType: "bridge_service_request", entityId: request.id,
        metadata: { quoteId: quote.id, serviceCode: service.code, subtotalPaise: subtotal, taxPaise, totalPaise: total },
      }, tx);
      return { quoteId: quote.id, quoteNumber, subtotalPaise: subtotal, taxPaise, totalPaise: total };
    });
    return result;
  });

export const transitionBridgeServiceRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ data: transitionSchema }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireSuperAdmin(context.userId, context.aal);
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; status: string; requester_user_id: string; organization_id: string | null;
      }>`
        select id::text,status,requester_user_id,organization_id::text
        from bridge_service_requests where id=${data.data.requestId}::uuid for update
      `;
      const request = rows[0];
      if (!request) throw new Error("Service request not found");
      const allowed: Record<string, string[]> = {
        SUBMITTED: ["UNDER_REVIEW","CANCELLED"],
        PAID: ["ASSIGNED"],
        ASSIGNED: ["IN_PROGRESS"],
        IN_PROGRESS: ["REVIEW"],
        REVIEW: ["COMPLETED"],
      };
      if (!(allowed[request.status] ?? []).includes(data.data.toStatus)) {
        throw new Error("Invalid service request transition");
      }
      if (data.data.toStatus === "ASSIGNED" && !data.data.provider?.trim()) {
        throw new Error("A named provider is required");
      }
      if (data.data.toStatus === "COMPLETED" && !data.data.deliveryEvidenceUrl) {
        throw new Error("HTTPS delivery evidence is required");
      }
      const updated = await tx<{ id: string }>`
        update bridge_service_requests
        set status=${data.data.toStatus},
            assigned_provider=case when ${data.data.toStatus}='ASSIGNED' then ${data.data.provider ?? null} else assigned_provider end,
            delivery_evidence_url=case when ${data.data.toStatus}='COMPLETED' then ${data.data.deliveryEvidenceUrl ?? null} else delivery_evidence_url end,
            completed_at=case when ${data.data.toStatus}='COMPLETED' then now() else completed_at end,
            updated_at=now()
        where id=${request.id}::uuid and status=${request.status}
        returning id::text as id
      `;
      if (!updated[0]) throw new Error("Service request changed before update");
      await tx`
        insert into bridge_service_request_events(request_id,from_status,to_status,actor_user_id,note)
        values (${request.id}::uuid,${request.status},${data.data.toStatus},${actor.userId},${data.data.note ?? null})
      `;
      const message = "Your service request is now " + data.data.toStatus.replaceAll("_"," ") + ".";
      await tx`
        insert into bridge_service_request_notifications(request_id,recipient_user_id,title,message)
        values (${request.id}::uuid,${request.requester_user_id},'Service request updated',${message})
      `;
      if (request.organization_id) {
        await tx`
          insert into bridge_service_request_notifications(request_id,organization_id,title,message)
          values (${request.id}::uuid,${request.organization_id}::uuid,'Studio service request updated',${message})
        `;
      }
      await writeAudit({
        actorUserId: actor.userId, action: "service.request_transition",
        entityType: "bridge_service_request", entityId: request.id,
        metadata: { from: request.status, to: data.data.toStatus },
      }, tx);
      return { requestId: request.id, status: data.data.toStatus };
    });
    return result;
  });
