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
      has_photo: boolean;
    }>`
      select e.id, e.category, e.brand, e.model, e.description, e.mount,
        e.specifications, e.quantity, e.currency, e.rental_rate_paise,
        e.rental_rate_unit, o.legal_name as provider_name,
        exists (select 1 from public.bridge_service_equipment_photos p where p.equipment_id = e.id) as has_photo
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
        o.legal_name as provider_name, b.shoot_location, b.start_at, b.end_at,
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


const createBookingInput = z.object({
  equipmentId: z.string().uuid(),
  startAt: z.string().datetime({ offset: true }),
  endAt: z.string().datetime({ offset: true }),
  quantity: z.number().int().min(1).max(100),
  shootLocation: z.string().trim().min(2).max(500),
  customerNote: z.string().trim().max(2000).default(""),
}).refine((value) => new Date(value.endAt).getTime() > new Date(value.startAt).getTime(), {
  message: "End time must be after start time",
  path: ["endAt"],
}).refine((value) => new Date(value.startAt).getTime() > Date.now(), {
  message: "Booking start must be in the future",
  path: ["startAt"],
});

export const createProductionServiceBooking = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(createBookingInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "service.booking.create");
    if (actor.internalRole || !["independent_creator", "studio", "buyer"].includes(actor.accountType)) {
      throw new Error("This account cannot create customer bookings");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [equipment] = await tx<{
        id: string;
        provider_organization_id: string;
        quantity: number;
        currency: string;
        rental_rate_paise: number | null;
        rental_rate_unit: string;
        listing_status: string;
        operational_status: string;
      }>`
        select id, provider_organization_id, quantity, currency, rental_rate_paise,
          rental_rate_unit, listing_status, operational_status
        from public.bridge_service_equipment
        where id = ${data.equipmentId}
        for share
      `;
      if (!equipment || equipment.listing_status !== "PUBLISHED" || equipment.operational_status !== "AVAILABLE") {
        throw new Error("This equipment is not available for booking");
      }
      if (data.quantity > equipment.quantity) {
        throw new Error("Requested quantity exceeds the listed equipment capacity");
      }
      const bookingNumber = `CB-PS-${crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
      const [booking] = await tx<{
        id: string;
        booking_number: string;
        status: string;
      }>`
        insert into public.bridge_service_bookings (
          booking_number, equipment_id, provider_organization_id,
          customer_user_id, customer_account_type, shoot_location,
          start_at, end_at, quantity, currency, customer_note,
          price_snapshot
        ) values (
          ${bookingNumber}, ${equipment.id}, ${equipment.provider_organization_id},
          ${actor.userId}, ${actor.accountType}, ${data.shootLocation},
          ${data.startAt}::timestamptz, ${data.endAt}::timestamptz,
          ${data.quantity}, ${equipment.currency}, ${data.customerNote},
          ${JSON.stringify({
            rentalRatePaise: equipment.rental_rate_paise,
            rentalRateUnit: equipment.rental_rate_unit,
            currency: equipment.currency,
          })}::jsonb
        )
        returning id, booking_number, status
      `;
      await tx`
        insert into public.bridge_service_booking_events (
          booking_id, from_status, to_status, actor_user_id, note
        ) values (${booking.id}, null, 'REQUESTED', ${actor.userId}, 'Customer booking request created')
      `;
      return booking;
    });
  });

const cancelBookingInput = z.object({ bookingId: z.string().uuid() });

export const cancelMyProductionServiceBooking = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(cancelBookingInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "service.booking.cancel_own");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [booking] = await tx<{
        id: string;
        status: string;
      }>`
        select id, status
        from public.bridge_service_bookings
        where id = ${data.bookingId} and customer_user_id = ${actor.userId}
        for update
      `;
      if (!booking) throw new Error("Booking not found");
      if (!["REQUESTED", "ACCEPTED"].includes(booking.status)) {
        throw new Error("Only requested or accepted bookings can be cancelled by the customer");
      }
      await tx`
        update public.bridge_service_bookings
        set status = 'CANCELLED', cancelled_at = now(), updated_at = now()
        where id = ${booking.id}
      `;
      await tx`
        insert into public.bridge_service_booking_events (
          booking_id, from_status, to_status, actor_user_id, note
        ) values (${booking.id}, ${booking.status}, 'CANCELLED', ${actor.userId}, 'Customer cancelled booking')
      `;
      return { id: booking.id, status: "CANCELLED" };
    });
  });
