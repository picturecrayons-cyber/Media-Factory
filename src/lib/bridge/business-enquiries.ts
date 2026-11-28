import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

const enquirySchema = z.object({
  category: z.enum(["PRODUCER", "STUDIO", "BUYER", "DISTRIBUTOR", "OTHER"]),
  contactName: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(320),
  companyName: z.string().trim().max(200).default(""),
  phone: z.string().trim().max(40).optional().default(""),
  country: z.string().trim().min(2).max(100).default("India"),
  message: z.string().trim().min(20).max(5000),
  website: z.string().max(500).optional().default(""),
});

const enquiryReviewSchema = z.object({
  enquiryId: z.string().min(1).max(80),
  status: z.enum(["IN_REVIEW", "QUALIFIED", "CLOSED"]),
  adminNotes: z.string().trim().max(4000).optional().default(""),
});

export const submitBusinessEnquiry = createServerFn({ method: "POST" })
  .inputValidator(enquirySchema)
  .handler(async ({ data }) => {
    // Honeypot submissions are acknowledged without being persisted.
    if (data.website.trim()) return { ok: true, message: "Enquiry received." };

    const sql = await getSql();
    const email = data.email.toLowerCase();
    const id = randomUUID();
    await sql.transaction(async (tx) => {
      // Serialize submissions for this normalized email so concurrent requests
      // cannot race past the per-hour limit.
      await tx`select pg_advisory_xact_lock(hashtextextended(${email}, 0))`;
      const recent = await tx<{ count: number }>`
        select count(*)::int as count
        from bridge_business_enquiries
        where lower(email) = ${email}
          and created_at > now() - interval '1 hour'
      `;
      if ((recent[0]?.count ?? 0) >= 3) {
        throw new Error("Enquiry limit reached. Please try again later.");
      }
      await tx`
        insert into bridge_business_enquiries (
          id, category, contact_name, email, company_name, phone,
          country, message, source, status
        ) values (
          ${id}, ${data.category}, ${data.contactName}, ${email},
          ${data.companyName}, ${data.phone || null}, ${data.country},
          ${data.message}, 'bridge_contact', 'NEW'
        )
      `;
    });
    return { ok: true, id, message: "Enquiry received. The Business Development team will review it." };
  });

export const listBusinessEnquiries = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    const sql = await getSql();
    const enquiries = await sql`
      select id, category, contact_name, email, company_name, phone, country,
        message, status, assigned_to, admin_notes, created_at, updated_at,
        reviewed_at, reviewed_by
      from bridge_business_enquiries
      order by case status when 'NEW' then 0 when 'IN_REVIEW' then 1
        when 'QUALIFIED' then 2 else 3 end, created_at desc
      limit 300
    `;
    return JSON.parse(JSON.stringify({ enquiries }, (_, value) =>
      typeof value === "bigint" ? value.toString() : value
    ));
  });

export const reviewBusinessEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(enquiryReviewSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string }>`
        select id, status from bridge_business_enquiries
        where id = ${data.enquiryId} for update
      `;
      if (!rows[0]) throw new Error("Enquiry not found");
      await tx`
        update bridge_business_enquiries
        set status = ${data.status},
            admin_notes = ${data.adminNotes || null},
            reviewed_at = now(),
            reviewed_by = ${actor.userId},
            updated_at = now()
        where id = ${data.enquiryId}
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "business_enquiry.reviewed",
        entityType: "bridge_business_enquiry",
        entityId: data.enquiryId,
        metadata: { fromStatus: rows[0].status, toStatus: data.status, hasNotes: Boolean(data.adminNotes) },
      }, tx);
    });
    return { ok: true };
  });
