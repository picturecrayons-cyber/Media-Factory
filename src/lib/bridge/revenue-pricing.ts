import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { revenueProductsFor, type RevenueAudience } from "./revenue-catalog";

export type CustomerServiceRate = {
  serviceCode: string;
  name: string;
  pricingMethod: string;
  unitLabel: string;
  currency: string | null;
  basePricePaise: number | null;
  minimumPricePaise: number | null;
  effectiveFrom: string | null;
  version: number | null;
  fulfillmentStatus: "UNVERIFIED" | "AVAILABLE" | "LIMITED" | "PAUSED";
};

function revenueAudience(accountType: string): RevenueAudience | null {
  if (accountType === "independent_creator") return "creator";
  if (accountType === "studio" || accountType === "buyer" || accountType === "investor") {
    return accountType;
  }
  return null;
}

/**
 * Customer-safe rate lookup. Internal vendor costs, margins, pricing formulae,
 * configuration JSON and private notes are deliberately excluded from this DTO.
 * The service catalogue and active, effective rate version remain authoritative.
 */
export const getCustomerRevenueRates = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) return { audience: null, rates: [] as CustomerServiceRate[] };

    const audience = revenueAudience(actor.accountType);
    if (!audience) return { audience: null, rates: [] as CustomerServiceRate[] };

    const codes = [...new Set(
      revenueProductsFor(audience).flatMap((product) => product.serviceCodes ?? []),
    )];
    if (!codes.length) return { audience, rates: [] as CustomerServiceRate[] };

    const sql = await getSql();
    const rows = await sql.query<{
      service_code: string;
      name: string;
      pricing_method: string;
      unit_label: string;
      currency: string | null;
      base_price_paise: number | null;
      minimum_price_paise: number | null;
      effective_from: string | null;
      version: number | null;
      fulfillment_status: "UNVERIFIED" | "AVAILABLE" | "LIMITED" | "PAUSED";
    }>(
      `select c.code as service_code,c.name,c.pricing_method,c.unit_label,
        r.currency,r.base_price_paise,r.minimum_price_paise,r.effective_from,r.version,c.fulfillment_status
      from public.bridge_service_catalog c
      left join lateral (
        select currency,base_price_paise,minimum_price_paise,effective_from,version
        from public.bridge_service_rates
        where service_code=c.code and active=true and currency='INR'
          and effective_from<=now() and (effective_to is null or effective_to>now())
        order by effective_from desc,version desc limit 1
      ) r on true
      where c.code = any($1::text[]) and c.active=true and c.customer_visible=true
      order by c.category,c.name`,
      [codes],
    );

    return {
      audience,
      rates: rows.map((row) => ({
        serviceCode: row.service_code,
        name: row.name,
        pricingMethod: row.pricing_method,
        unitLabel: row.unit_label,
        currency: row.currency,
        basePricePaise: row.base_price_paise === null ? null : Number(row.base_price_paise),
        minimumPricePaise: row.minimum_price_paise === null ? null : Number(row.minimum_price_paise),
        effectiveFrom: row.effective_from,
        version: row.version === null ? null : Number(row.version),
        fulfillmentStatus: row.fulfillment_status,
      })),
    };
  });
