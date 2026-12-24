import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

const browseInput = z.object({
  category: z.enum(["CAMERA", "LENS", "ACCESSORY", "LIGHTING", "AUDIO", "SUPPORT", "OTHER"]).optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(60).default(30),
});

export const browseProductionEquipment = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .inputValidator(browseInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "service.marketplace.browse");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      category: string;
      brand: string;
      model: string;
      description: string;
      mount: string | null;
      specifications: Record<string, unknown>;
      quantity: number;
      currency: string;
      rental_rate_paise: number | null;
      rental_rate_unit: string;
      provider_name: string;
      photo_object_key: string | null;
    }>`
      select e.id, e.category, e.brand, e.model, e.description, e.mount,
        e.specifications, e.quantity, e.currency, e.rental_rate_paise,
        e.rental_rate_unit, o.name as provider_name,
        (select p.object_key from public.bridge_service_equipment_photos p
          where p.equipment_id = e.id order by p.display_order, p.created_at limit 1) as photo_object_key
      from public.bridge_service_equipment e
      join public.bridge_organizations o on o.id = e.provider_organization_id
      where e.listing_status = 'PUBLISHED'
        and e.operational_status = 'AVAILABLE'
        and (e.category = ${data.category ?? null} or ${data.category ?? null} is null)
        and (
          ${data.search ?? null} is null
          or concat_ws(' ', e.brand, e.model, e.description, e.mount) ilike '%' || ${data.search ?? ""} || '%'
        )
      order by e.created_at desc
      limit ${data.limit}
    `;
    return rows;
  });

export const getMyProductionServiceBookings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "service.booking.read_own");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      booking_number: string;
      equipment_id: string;
      brand: string;
      model: string;
      category: string;
      provider_name: string;
      shoot_location: string;
      start_at: string | Date;
      end_at: string | Date;
      quantity: number;
      status: string;
      currency: string;
      quoted_amount_paise: number | null;
      requested_at: string | Date;
      confirmed_at: string | Date | null;
      returned_at: string | Date | null;
    }>`
      select b.id, b.booking_number, b.equipment_id, e.brand, e.model, e.category,
        o.name as provider_name, b.shoot_location, b.start_at, b.end_at,
        b.quantity, b.status, b.currency, b.quoted_amount_paise,
        b.requested_at, b.confirmed_at, b.returned_at
      from public.bridge_service_bookings b
      join public.bridge_service_equipment e on e.id = b.equipment_id
      join public.bridge_organizations o on o.id = b.provider_organization_id
      where b.customer_user_id = ${actor.userId}
      order by b.created_at desc
      limit 100
    `;
    return rows;
  });
