import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertBuyerPublishable } from "./buyer-visibility";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

const dealRequestSchema = z.object({
  titleId: z.string().min(8).max(128),
  territories: z.array(z.string().trim().min(2).max(80)).min(1).max(100),
  mediaRights: z.array(z.string().trim().min(2).max(80)).min(1).max(30),
  languages: z.array(z.string().trim().min(2).max(40)).min(1).max(30),
  windowStart: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/),
  windowEnd: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/),
  isExclusive: z.boolean().default(false),
  note: z.string().trim().max(2000).optional(),
}).superRefine((value, ctx) => {
  if (value.windowEnd < value.windowStart) {
    ctx.addIssue({ code: "custom", path: ["windowEnd"], message: "Rights window end must be on or after its start." });
  }
  for (const [field, values] of [["territories", value.territories], ["mediaRights", value.mediaRights], ["languages", value.languages]] as const) {
    if (new Set(values.map((v) => v.toLowerCase())).size !== values.length) {
      ctx.addIssue({ code: "custom", path: [field], message: "Remove duplicate selections." });
    }
  }
});

export const listOwnBuyerDeals = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "buyer" || actor.internalRole) throw new Error("Buyer account required");
    assertPermission(actor, "payment.create_order");
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; status: string; territories: string[];
      media_rights: string[]; languages: string[]; window_start: string | null; window_end: string | null;
      is_exclusive: boolean; currency: string; created_at: string; updated_at: string;
    }>`
      select d.id, d.title_id, t.name as title_name, d.status, d.territories, d.media_rights,
        d.languages, d.window_start, d.window_end, d.is_exclusive, d.currency, d.created_at, d.updated_at
      from bridge_deals d
      join bridge_titles t on t.id = d.title_id
      where d.buyer_id = ${actor.userId}
      order by d.created_at desc
      limit 100
    `;
    return { deals: JSON.parse(JSON.stringify(rows)) };
  });

export const createBuyerDealRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(dealRequestSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "buyer" || actor.internalRole) throw new Error("Buyer account required");
    assertPermission(actor, "payment.create_order");

    const sql = await getSql();
    const created = await sql.transaction(async (tx) => {
      const titles = await tx<{ id: string; name: string; status: string }>`
        select id, name, status from bridge_titles
        where id = ${data.titleId} and merged_into_title_id is null
        for update
      `;
      const title = titles[0];
      if (!title || !["LIVE_FOR_BUYERS", "IN_NEGOTIATION"].includes(title.status)) {
        throw new Error("Title is not open for buyer deal requests.");
      }

      // Bridge publication eligibility is rechecked server-side at request time.
      await assertBuyerPublishable(title.id);

      // Only committed/paid deals block overlapping exclusive rights. Requests
      // remain non-binding and never reserve rights or grant playback/download.
      const conflicts = await tx<{ id: string }>`
        select id
        from bridge_deals
        where title_id = ${title.id}
          and status in ('TERMS_AGREED', 'PAYMENT_PENDING', 'PAID', 'LICENSE_ACTIVE')
          and territories && ${data.territories}::text[]
          and media_rights && ${data.mediaRights}::text[]
          and languages && ${data.languages}::text[]
          and (window_start is null or window_start <= ${data.windowEnd}::date)
          and (window_end is null or window_end >= ${data.windowStart}::date)
          and (is_exclusive = true or ${data.isExclusive} = true)
        limit 1
      `;
      if (conflicts[0]) {
        throw new Error("Requested rights overlap an existing committed exclusive deal. Refine the territory, language, media rights or window.");
      }

      const rows = await tx<{ id: string }>`
        insert into bridge_deals (
          title_id, buyer_id, status, territories, media_rights, languages,
          window_start, window_end, is_exclusive, currency, deal_terms
        ) values (
          ${title.id}, ${actor.userId}, 'REQUESTED', ${data.territories}::text[],
          ${data.mediaRights}::text[], ${data.languages}::text[],
          ${data.windowStart}::date, ${data.windowEnd}::date, ${data.isExclusive},
          'INR', ${JSON.stringify({ buyerNote: data.note ?? null, requestType: "buyer_deal_request" })}::jsonb
        )
        returning id::text
      `;
      const dealId = rows[0]?.id;
      if (!dealId) throw new Error("Unable to create deal request.");

      await writeAudit({
        actorUserId: actor.userId,
        action: "buyer.deal_request.created",
        entityType: "bridge_deal",
        entityId: dealId,
        metadata: {
          titleId: title.id,
          territories: data.territories,
          mediaRights: data.mediaRights,
          languages: data.languages,
          windowStart: data.windowStart,
          windowEnd: data.windowEnd,
          isExclusive: data.isExclusive,
        },
      }, tx);
      return { id: dealId, titleId: title.id, titleName: title.name, status: "REQUESTED" as const };
    });
    return { deal: created };
  });
