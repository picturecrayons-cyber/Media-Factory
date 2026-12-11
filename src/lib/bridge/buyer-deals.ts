import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { canReadBuyerDeal } from "./rbac";

export type BuyerDealSummary = {
  id: string;
  titleId: string;
  titleName: string;
  status: string;
  territories: string[];
  languages: string[];
  mediaRights: string[];
  windowStart: string | null;
  windowEnd: string | null;
  updatedAt: string;
};

/**
 * Deal Room list is server-authorized against the authenticated Buyer tenant.
 * A deal assigned to an organization is never inherited by a different Buyer
 * organization or by an individual Buyer who happens to know its identifier.
 */
export const listBuyerDeals = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ deals: BuyerDealSummary[] }> => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "buyer") {
      throw new Error("Buyer account required");
    }

    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      buyer_id: string;
      buyer_organization_id: string | null;
      status: string;
      territories: string[] | null;
      languages: string[] | null;
      media_rights: string[] | null;
      window_start: string | Date | null;
      window_end: string | Date | null;
      updated_at: string | Date | null;
    }>`
      select d.id, d.title_id, t.name as title_name, d.buyer_id,
             d.buyer_organization_id, d.status, d.territories, d.languages,
             d.media_rights, d.window_start, d.window_end, d.updated_at
      from bridge_deals d
      join bridge_titles t on t.id = d.title_id
      where (
        (d.buyer_organization_id is not null and d.buyer_organization_id = ${actor.organizationId ?? null}::uuid)
        or
        (d.buyer_organization_id is null and d.buyer_id = ${actor.userId})
      )
      order by d.updated_at desc nulls last
      limit 200
    `;

    const deals = rows.flatMap((row) => {
      if (!canReadBuyerDeal(actor, {
        buyerUserId: row.buyer_id,
        buyerOrganizationId: row.buyer_organization_id,
      })) return [];
      return [{
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        status: row.status,
        territories: row.territories ?? [],
        languages: row.languages ?? [],
        mediaRights: row.media_rights ?? [],
        windowStart: row.window_start ? String(row.window_start) : null,
        windowEnd: row.window_end ? String(row.window_end) : null,
        updatedAt: row.updated_at ? String(row.updated_at) : "",
      }];
    });

    return { deals };
  });
