import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { canSubmitBuyerInquiry, canReviewBuyerInquiries } from "./rbac";

const CONSENT_VERSION = "bridge-buyer-contact-2026-12-04";

const submitInput = z.object({
  titleId: z.string().min(8).nullable(),
  requestType: z.enum(["CATALOGUE_INFORMATION", "LICENSING_INTEREST", "PRIVATE_SCREENER"]),
  contactName: z.string().trim().min(2).max(120),
  contactEmail: z.string().trim().email().max(254),
  organizationName: z.string().trim().max(160).optional().default(""),
  message: z.string().trim().min(10).max(3000),
  contactConsent: z.literal(true),
});

export const submitBuyerInquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(submitInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!canSubmitBuyerInquiry(actor)) throw new Error("Buyer account required");
    if (data.requestType === "PRIVATE_SCREENER" && !data.titleId) {
      throw new Error("Select a published title for a private screener request");
    }

    const sql = await getSql();
    let titleName: string | null = null;
    if (data.titleId) {
      const [title] = await sql<{ name: string }>`
        select name from public.bridge_titles
        where id = ${data.titleId}
          and public.bridge_title_buyer_visibility(id)
        limit 1
      `;
      if (!title) throw new Error("This title is not currently available for Buyer enquiries");
      titleName = title.name;
    }

    return sql.transaction(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${`buyer-inquiry:${actor.userId}`},0))`;
      const [recent] = await tx<{ count: number }>`
        select count(*)::int as count
        from public.bridge_buyer_inquiries
        where buyer_user_id = ${actor.userId}
          and created_at > now() - interval '1 hour'
      `;
      if (recent.count >= 5) throw new Error("Inquiry limit reached. Please try again later.");

      const [created] = await tx<{ id: string; status: string; created_at: string }>`
        insert into public.bridge_buyer_inquiries
          (buyer_user_id,title_id,request_type,contact_name,contact_email,organization_name,
           message,contact_consent,consent_version,consent_at)
        values (
          ${actor.userId},${data.titleId},${data.requestType},${data.contactName},
          ${data.contactEmail.toLowerCase()},${data.organizationName || null},
          ${data.message},true,${CONSENT_VERSION},now()
        )
        returning id,status,created_at
      `;
      await tx`
        insert into public.bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
        values (
          ${actor.userId},'buyer.inquiry.submitted','bridge_buyer_inquiry',${created.id},
          ${JSON.stringify({ requestType: data.requestType, titleId: data.titleId, titleName, consentVersion: CONSENT_VERSION })}
        )
      `;
      return { id: created.id, status: created.status, createdAt: new Date(created.created_at).toISOString() };
    });
  });

export const listBuyerInquiries = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({}))
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!canReviewBuyerInquiries(actor)) throw new Error("Forbidden");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      buyer_user_id: string;
      title_id: string | null;
      title_name: string | null;
      request_type: string;
      contact_name: string;
      contact_email: string;
      organization_name: string | null;
      message: string;
      status: string;
      consent_version: string;
      consent_at: string | Date;
      created_at: string | Date;
    }>`
      select i.id,i.buyer_user_id,i.title_id,t.name as title_name,i.request_type,
        i.contact_name,i.contact_email,i.organization_name,i.message,i.status,
        i.consent_version,i.consent_at,i.created_at
      from public.bridge_buyer_inquiries i
      left join public.bridge_titles t on t.id=i.title_id
      order by i.created_at desc
      limit 100
    `;
    return { inquiries: rows.map((r) => ({
      id: r.id,
      buyerUserId: r.buyer_user_id,
      titleId: r.title_id,
      titleName: r.title_name,
      requestType: r.request_type,
      contactName: r.contact_name,
      contactEmail: r.contact_email,
      organizationName: r.organization_name,
      message: r.message,
      status: r.status,
      consentVersion: r.consent_version,
      consentAt: new Date(r.consent_at).toISOString(),
      createdAt: new Date(r.created_at).toISOString(),
    })) };
  });

const updateStatusInput = z.object({
  inquiryId: z.string().uuid(),
  status: z.enum(["IN_REVIEW", "RESPONDED", "CLOSED"]),
});

export const updateBuyerInquiryStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateStatusInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!canReviewBuyerInquiries(actor)) throw new Error("Forbidden");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [updated] = await tx<{ id: string; status: string }>`
        update public.bridge_buyer_inquiries
        set status=${data.status},reviewed_by=${actor.userId},reviewed_at=now(),updated_at=now()
        where id=${data.inquiryId}
          and status <> 'CLOSED'
          and (status <> 'RESPONDED' or ${data.status} = 'CLOSED')
        returning id,status
      `;
      if (!updated) throw new Error("Inquiry not found");
      await tx`
        insert into public.bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
        values (
          ${actor.userId},'buyer.inquiry.status_changed','bridge_buyer_inquiry',${updated.id},
          ${JSON.stringify({ status: updated.status })}::jsonb
        )
      `;
      return { id: updated.id, status: updated.status };
    });
  });
