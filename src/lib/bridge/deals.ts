import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { writeAudit } from "./audit";

const founderDealStatus = z.enum(["REQUESTED", "IN_REVIEW", "NEGOTIATING", "TERMS_AGREED", "PAYMENT_PENDING", "REJECTED"]);
const transitions: Record<z.infer<typeof founderDealStatus>, readonly string[]> = {
  REQUESTED: ["IN_REVIEW", "REJECTED"],
  IN_REVIEW: ["NEGOTIATING", "REJECTED"],
  NEGOTIATING: ["TERMS_AGREED", "REJECTED"],
  TERMS_AGREED: ["NEGOTIATING", "PAYMENT_PENDING", "REJECTED"],
  PAYMENT_PENDING: ["REJECTED"],
  REJECTED: [],
};

/** Founder-only deal operations. Paid/licensed states are never manually writable. */
export const listFounderDeals = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "deals.read");
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; buyer_id: string;
      buyer_name: string; buyer_email: string; status: string; territories: string[];
      media_rights: string[]; languages: string[]; window_start: string | Date | null;
      window_end: string | Date | null; is_exclusive: boolean | null;
      license_fee: string | number; currency: string | null; deal_terms: unknown;
      created_at: string | Date | null; updated_at: string | Date | null;
    }>`
      select d.id::text, d.title_id, t.name as title_name, d.buyer_id,
        p.display_name as buyer_name, p.email as buyer_email, d.status,
        d.territories, d.media_rights, d.languages, d.window_start, d.window_end,
        d.is_exclusive, d.license_fee, d.currency, d.deal_terms, d.created_at, d.updated_at
      from bridge_deals d
      join bridge_titles t on t.id=d.title_id
      join bridge_profiles p on p.user_id=d.buyer_id
      order by d.updated_at desc nulls last, d.created_at desc
      limit 500
    `;
    return { deals: rows };
  });

export const updateFounderDealStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    dealId: z.string().uuid(),
    status: founderDealStatus,
    note: z.string().trim().min(8).max(2000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "deals.manage");
    if (actor.internalRole !== "super_admin") throw new Error("Founder Super Admin required");

    const db = await getSql();
    return db.transaction(async (tx) => {
      const [deal] = await tx<{ id: string; title_id: string; buyer_id: string; status: string }>`
        select id::text, title_id, buyer_id, status from bridge_deals where id=${data.dealId}::uuid for update
      `;
      if (!deal) throw new Error("Deal not found");
      if (!transitions[deal.status as keyof typeof transitions]?.includes(data.status)) {
        throw new Error(`Invalid deal transition: ${deal.status} → ${data.status}`);
      }
      if (data.status === "PAYMENT_PENDING") {
        const [payment] = await tx<{ id: string }>`
          select id::text from bridge_payments
          where title_id=${deal.title_id} and user_id=${deal.buyer_id}
            and purpose='title_license' and status in ('created','pending')
          order by created_at desc limit 1
        `;
        if (!payment) throw new Error("A pending payment order is required before moving a deal to PAYMENT_PENDING");
      }
      await tx`update bridge_deals set status=${data.status}, updated_at=now() where id=${data.dealId}::uuid`;
      await writeAudit({
        actorUserId: actor.userId,
        action: "deal.status_updated",
        entityType: "bridge_deal",
        entityId: data.dealId,
        metadata: { titleId: deal.title_id, buyerId: deal.buyer_id, from: deal.status, to: data.status, note: data.note },
      }, tx);
      return { ok: true, status: data.status };
    });
  });
