import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { revenueProductByCode } from "./revenue-catalog";

// Authenticated dashboard revenue requests reuse the existing Business
// Enquiries queue (Super Admin already reviews it; Do-next surfaces it).
// No price is charged here: unpriced products are quote-on-enquiry until
// the founder confirms pricing, then the existing service quote/order/
// Razorpay engine (service-revenue.ts) collects payment.

const requestSchema = z.object({
  productCode: z.string().trim().min(2).max(60),
  note: z.string().trim().max(1000).optional().default(""),
});

const CATEGORY_BY_ACCOUNT: Record<string, string> = {
  creator: "PRODUCER",
  studio: "STUDIO",
  buyer: "BUYER",
  investor: "OTHER",
};

export const requestRevenueQuote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(requestSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const product = revenueProductByCode(data.productCode);
    if (!product) throw new Error("Unknown product");
    const rawAudience = String(actor.accountType ?? "").toLowerCase();
    const audience = rawAudience === "independent_creator" ? "creator" : rawAudience;
    if (!product.audiences.includes(audience as never) && !actor.internalRole) {
      throw new Error("This product is not available for your account type");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${actor.userId + ":" + product.code}))`;
      const recent = await tx<{ count: number }>`
        select count(*)::int as count from bridge_business_enquiries
        where submitter_user_id = ${actor.userId}
          and source = ${"dashboard_revenue:" + product.code}
          and created_at > now() - interval '1 day'`;
      if ((recent[0]?.count ?? 0) >= 3) {
        throw new Error("You already requested this today — Bridge will reply with a quote.");
      }
      const id = crypto.randomUUID();
      const message =
        `Dashboard revenue request: ${product.name} (${product.code}). ` +
        `Account: ${audience || "internal"}. ` +
        (data.note ? `Note: ${data.note}` : "Please send a quote.");
      await tx`
        insert into bridge_business_enquiries (
          id, category, enquiry_type, contact_name, email, company_name,
          phone, country, message, source, status, submitter_user_id,
          created_at, updated_at
        ) values (
          ${id}, ${CATEGORY_BY_ACCOUNT[audience] ?? "OTHER"}, ${product.enquiryType},
          ${actor.displayName.trim().length >= 2 ? actor.displayName.trim() : 'Bridge user'}, ${actor.email.toLowerCase()},
          ${actor.organizationName ?? ""}, null, 'India', ${message},
          ${"dashboard_revenue:" + product.code}, 'NEW', ${actor.userId}, now(), now()
        )`;
      await writeAudit({
        actorUserId: actor.userId,
        action: "revenue.quote_requested",
        entityType: "bridge_business_enquiry",
        entityId: id,
        metadata: { productCode: product.code, audience },
      }, tx);
      // Notify every Super Admin in-app so the quote request is seen at once.
      const admins = await tx<{ user_id: string }>`
        select user_id from bridge_profiles where internal_role = 'super_admin'`;
      for (const admin of admins) {
        await tx`
          insert into bridge_notifications (event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
          values (${"quote-request:" + id + ":" + admin.user_id}, ${admin.user_id}, 'BUSINESS',
            ${"Quote requested: " + product.name},
            ${actor.displayName + " (" + actor.email + ") requested a quote for " + product.name + ". Open Business Enquiries to reply."},
            '/admin/enquiries', 'bridge_business_enquiry', ${id})
          on conflict (event_key) do nothing`.catch(() => undefined);
      }
      return { ok: true, id, product: product.name };
    });
  });


/** Customer sees only their own submitted service/quotation requests; Admin notes remain private. */
export const listMyRevenueRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql.query<{
      id: string;
      source: string;
      enquiry_type: string;
      status: string;
      created_at: string;
      updated_at: string;
    }>(
      `select id,source,enquiry_type,status,created_at,updated_at
      from public.bridge_business_enquiries
      where submitter_user_id=$1 and source like 'dashboard_revenue:%'
      order by created_at desc
      limit 50`,
      [actor.userId],
    );
    return rows.map((row) => {
      const productCode = row.source.slice("dashboard_revenue:".length);
      return {
        id: row.id,
        productCode,
        productName: revenueProductByCode(productCode)?.name ?? "Bridge service request",
        enquiryType: row.enquiry_type,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });
  });
