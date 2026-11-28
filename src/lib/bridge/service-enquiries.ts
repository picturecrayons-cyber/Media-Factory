import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canOperateOnTitle } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

const titleInput = z.object({ titleId: z.string().min(8) });

async function authorizedTitle(userId: string, titleId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  assertPermission(actor, "service.quote_create");
  const title = await loadTitle(titleId);
  if (!title || !canOperateOnTitle(actor, title, "title.read_own", "title.read_catalog")) throw new Error("Not found");
  return { actor, title };
}

export const listTitleServiceSuggestions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(titleInput)
  .handler(async ({ context, data }) => {
    const { title } = await authorizedTitle(context.userId, data.titleId);
    const sql = await getSql();
    const [assets, services] = await Promise.all([
      sql.query<{ kind: string }>(
        "select distinct kind from public.bridge_assets where title_id=$1 and byte_size>0",
        [title.id],
      ),
      sql.query<{ code: string; category: string; name: string; description: string; pricing_method: string; unit_label: string }>(
        "select code,category,name,description,pricing_method,unit_label from public.bridge_service_catalog where active=true and customer_visible=true order by category,name",
        [],
      ),
    ]);
    const kinds = new Set(assets.map((asset) => asset.kind));
    const missing: Array<{ category: string; reason: string }> = [];
    if (!kinds.has("poster_vertical") && !kinds.has("poster")) missing.push({ category: "PREPARE", reason: "No poster artwork is attached yet" });
    if (!kinds.has("subtitle")) missing.push({ category: "LOCALIZE", reason: "No subtitle file is attached yet" });
    if (!kinds.has("master")) missing.push({ category: "MASTER", reason: "No master file is attached yet" });
    if (title.status === "RIGHTS_REVIEW") missing.push({ category: "RIGHTS", reason: "Rights and legal evidence are awaiting review" });
    if (title.status === "LICENSING_READY") missing.push({ category: "DELIVER", reason: "Your title may need destination-specific delivery preparation" });
    const suggestions = services.flatMap((service) => {
      const match = missing.find((item) => item.category === service.category);
      return match ? [{ ...service, reason: match.reason }] : [];
    });
    return { suggestions };
  });

const enquiryInput = z.object({
  titleId: z.string().min(8),
  serviceCode: z.string().min(2).max(80),
  note: z.string().trim().max(1000).default(""),
});

export const requestTitleServiceEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(enquiryInput)
  .handler(async ({ context, data }) => {
    const { actor, title } = await authorizedTitle(context.userId, data.titleId);
    const sql = await getSql();
    const service = await sql.query<{ code: string; name: string }>(
      "select code,name from public.bridge_service_catalog where code=$1 and active=true and customer_visible=true limit 1",
      [data.serviceCode],
    );
    if (!service[0]) throw new Error("This service is not currently available for enquiries");
    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_service_enquiries(title_id,requester_user_id,service_code,request_note) values($1,$2,$3,$4) on conflict (title_id,requester_user_id,service_code) where status in ('REQUESTED','QUOTED') do nothing returning id",
      [title.id, actor.userId, service[0].code, data.note],
    );
    const created = Boolean(rows[0]?.id);
    let enquiryId = rows[0]?.id;
    if (!enquiryId) {
      const existing = await sql.query<{ id: string }>(
        "select id from public.bridge_service_enquiries where title_id=$1 and requester_user_id=$2 and service_code=$3 and status in ('REQUESTED','QUOTED') limit 1",
        [title.id, actor.userId, service[0].code],
      );
      enquiryId = existing[0]?.id;
    }
    if (!enquiryId) throw new Error("Service enquiry could not be recorded");
    if (created) {
      await writeAudit({
        actorUserId: actor.userId,
        action: "service.enquiry_requested",
        entityType: "bridge_service_enquiry",
        entityId: enquiryId,
        metadata: { titleId: title.id, serviceCode: service[0].code },
      });
    }
    return { enquiryId, status: "REQUESTED" as const, serviceName: service[0].name, alreadyRequested: !created };
  });

export const listAdminServiceEnquiries = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.internalRole || !["admin","super_admin"].includes(actor.internalRole)) throw new Error("Forbidden");
    assertPermission(actor, "service.quote_create");
    const sql = await getSql();
    const rows = await sql.query<{
      id: string; title_id: string; title_name: string; requester_user_id: string;
      service_code: string; service_name: string; request_note: string; status: string; created_at: string | Date;
    }>(
      "select e.id,e.title_id,t.name as title_name,e.requester_user_id,e.service_code,c.name as service_name,e.request_note,e.status,e.created_at from public.bridge_service_enquiries e join public.bridge_titles t on t.id=e.title_id join public.bridge_service_catalog c on c.code=e.service_code where e.status='REQUESTED' order by e.created_at asc limit 100",
      [],
    );
    return { enquiries: rows.map((row) => ({ ...row, created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at) })) };
  });

export const listMyTitleServiceEnquiries = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(titleInput)
  .handler(async ({ context, data }) => {
    const { actor, title } = await authorizedTitle(context.userId, data.titleId);
    const sql = await getSql();
    const rows = await sql.query<{ service_code: string; status: string; created_at: string | Date }>(
      "select service_code,status,created_at from public.bridge_service_enquiries where title_id=$1 and requester_user_id=$2 order by created_at desc",
      [title.id, actor.userId],
    );
    return { enquiries: rows.map((row) => ({ serviceCode: row.service_code, status: row.status, createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at) })) };
  });
