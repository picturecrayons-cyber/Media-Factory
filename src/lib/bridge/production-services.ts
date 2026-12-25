import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

const equipmentPhotoInput = z.object({
  equipmentId: z.string().uuid(),
  filename: z.string().trim().min(1).max(120),
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  byteSize: z.number().int().positive().max(15 * 1024 * 1024),
});
const confirmEquipmentPhotoInput = z.object({
  equipmentId: z.string().uuid(),
  objectKey: z.string().trim().min(1).max(1024),
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  byteSize: z.number().int().positive().max(15 * 1024 * 1024),
});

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
      specifications: string;
      quantity: number;
      currency: string;
      rental_rate_paise: number | null;
      rental_rate_unit: string;
      provider_name: string;
      has_photo: boolean;
      photo_object_key: string | null;
    }>`
      select e.id, e.category, e.brand, e.model, e.description, e.mount,
        e.specifications::text as specifications, e.quantity, e.currency, e.rental_rate_paise,
        e.rental_rate_unit, o.legal_name as provider_name,
        exists (select 1 from public.bridge_service_equipment_photos p where p.equipment_id = e.id) as has_photo,
        (select p.object_key from public.bridge_service_equipment_photos p where p.equipment_id = e.id order by p.display_order, p.created_at limit 1) as photo_object_key
      from public.bridge_service_equipment e
      join public.bridge_organizations o on o.id = e.provider_organization_id
      join public.bridge_service_provider_approvals approval
        on approval.organization_id = e.provider_organization_id
        and approval.status = 'APPROVED'
      where o.status = 'active'
        and e.listing_status = 'PUBLISHED'
        and e.operational_status = 'AVAILABLE'
        and (e.category = ${data.category ?? null} or ${data.category ?? null} is null)
        and (
          ${data.search ?? null} is null
          or concat_ws(' ', e.brand, e.model, e.description, e.mount) ilike '%' || ${data.search ?? ""} || '%'
        )
      order by e.created_at desc
      limit ${data.limit}
    `;
    const { signDownload } = await import("./oci-object-storage.server");
    return Promise.all(rows.map(async ({ photo_object_key, ...row }) => ({
      ...row,
      photo_url: photo_object_key ? (await signDownload({ key: photo_object_key, expiresIn: 300 })).url : null,
    })));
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
      `;
      if (!equipment || equipment.listing_status !== "PUBLISHED" || equipment.operational_status !== "AVAILABLE") {
        throw new Error("This equipment is not available for booking");
      }
      const providerApproval = await tx<{ status: string }>`
        select a.status from public.bridge_service_provider_approvals a
        join public.bridge_organizations o on o.id = a.organization_id and o.status = 'active'
        where a.organization_id = ${equipment.provider_organization_id}::uuid
        limit 1
      `;
      if (providerApproval[0]?.status !== "APPROVED") {
        throw new Error("This equipment provider is not currently approved by Crayons Bridge");
      }
      if (data.quantity > equipment.quantity) {
        throw new Error("Requested quantity exceeds the listed equipment capacity");
      }
      // Rental bookings must have a configured daily rate. Do not silently
      // create a zero-priced booking or apply an hourly/weekly/custom rate.
      if (equipment.rental_rate_paise === null || equipment.rental_rate_paise <= 0 ||
          equipment.rental_rate_unit !== "DAY") {
        throw new Error("RENTAL_RATE_CONFIGURATION_REQUIRED: configure an approved positive daily rate before accepting a booking");
      }
      const durationMs = new Date(data.endAt).getTime() - new Date(data.startAt).getTime();
      const rentalDays = Math.ceil(durationMs / (24 * 60 * 60 * 1000));
      if (!Number.isSafeInteger(rentalDays) || rentalDays < 1) {
        throw new Error("A valid rental duration is required");
      }
      const quotedAmountPaise = equipment.rental_rate_paise * data.quantity * rentalDays;
      if (!Number.isSafeInteger(quotedAmountPaise) || quotedAmountPaise <= 0) {
        throw new Error("Calculated rental amount is invalid");
      }
      const advanceAmountPaise = Math.ceil(quotedAmountPaise * 0.25);
      const balanceAmountPaise = quotedAmountPaise - advanceAmountPaise;
      const workStartDate = new Date(data.startAt);
      const seventhDayCheckpoint = new Date(workStartDate.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const bookingNumber = `CB-PS-${crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
      const [booking] = await tx<{
        id: string;
        booking_number: string;
        status: string;
      }>`
        insert into public.bridge_service_bookings (
          booking_number, equipment_id, provider_organization_id,
          customer_user_id, customer_account_type, shoot_location,
          start_at, end_at, quantity, currency, quoted_amount_paise, customer_note,
          price_snapshot
        ) values (
          ${bookingNumber}, ${equipment.id}, ${equipment.provider_organization_id},
          ${actor.userId}, ${actor.accountType}, ${data.shootLocation},
          ${data.startAt}::timestamptz, ${data.endAt}::timestamptz,
          ${data.quantity}, ${equipment.currency}, ${quotedAmountPaise}, ${data.customerNote},
          ${JSON.stringify({
            pricingVersion: 1,
            rentalRatePaise: equipment.rental_rate_paise,
            rentalRateUnit: equipment.rental_rate_unit,
            rentalDays,
            quantity: data.quantity,
            currency: equipment.currency,
            equipmentRentTotalPaise: quotedAmountPaise,
            advancePercent: 25,
            advanceAmountPaise,
            balancePercent: 75,
            balanceAmountPaise,
            workStartAt: data.startAt,
            seventhDaySettlementCheckpointAt: seventhDayCheckpoint,
            bataIncluded: false,
            ditIncluded: false,
            storageCloudIncluded: false,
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


const providerRoleSchema = z.enum(["ADMIN", "EQUIPMENT_MANAGER", "DIT_OPERATOR", "STAFF"]);
const providerRoleInput = z.object({
  userId: z.string().trim().min(1).max(160),
  role: providerRoleSchema,
});
const equipmentInput = z.object({
  category: z.enum(["CAMERA", "LENS", "ACCESSORY", "LIGHTING", "AUDIO", "SUPPORT", "OTHER"]),
  brand: z.string().trim().min(1).max(120),
  model: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).default(""),
  mount: z.string().trim().max(120).nullable().default(null),
  specifications: z.record(z.string(), z.unknown()).default({}),
  quantity: z.number().int().min(1).max(10000).default(1),
  currency: z.string().regex(/^[A-Z]{3}$/).default("INR"),
  rentalRatePaise: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().default(null),
  rentalRateUnit: z.enum(["HOUR", "DAY", "WEEK", "CUSTOM_QUOTE"]).default("DAY"),
});
const equipmentUpdateInput = equipmentInput.extend({
  equipmentId: z.string().uuid(),
  listingStatus: z.enum(["DRAFT", "PUBLISHED", "UNLISTED", "RETIRED"]),
  operationalStatus: z.enum(["AVAILABLE", "MAINTENANCE", "UNAVAILABLE"]),
});

async function requireApprovedProductionServiceProvider(
  sql: Awaited<ReturnType<typeof getSql>>,
  organizationId: string,
) {
  const rows = await sql<{ status: string }>`
    select status from public.bridge_service_provider_approvals
    where organization_id = ${organizationId}::uuid
    limit 1
  `;
  if (rows[0]?.status !== "APPROVED") {
    throw new Error("Crayons Bridge has not approved this Production Services provider. Listings and new bookings remain disabled.");
  }
}

async function requireProviderScope(userId: string, allowed: readonly string[]) {
  const actor = await requireVerifiedActor(userId);
  if (actor.accountType !== "studio" || actor.internalRole || !actor.organizationId) {
    throw new Error("A verified Studio organisation is required for provider operations");
  }
  const sql = await getSql();
  const memberships = await sql<{ membership_role: string }>`
    select m.membership_role
    from public.bridge_organization_memberships m
    join public.bridge_organizations o on o.id = m.organization_id and o.status = 'active'
    where m.organization_id = ${actor.organizationId}
      and m.user_id = ${actor.userId}
      and m.status = 'active'
    limit 1
  `;
  const membershipRole = memberships[0]?.membership_role;
  if (membershipRole === "owner") return { actor, sql, providerRole: "OWNER" };
  if (membershipRole === "admin") return { actor, sql, providerRole: "ADMIN" };
  const grants = await sql<{ provider_role: string }>`
    select provider_role
    from public.bridge_service_provider_roles
    where organization_id = ${actor.organizationId}
      and user_id = ${actor.userId}
      and revoked_at is null
  `;
  const granted = grants.map((row) => row.provider_role);
  // Select a role that is actually permitted for this operation. A user may
  // hold multiple grants; an unrelated higher-priority grant must not mask
  // the role required by the current endpoint.
  const providerRole = ["ADMIN", "EQUIPMENT_MANAGER", "DIT_OPERATOR", "STAFF"]
    .find((role) => granted.includes(role) && allowed.includes(role)) ?? null;
  if (!providerRole) {
    throw new Error("You do not have the required provider permission for this action");
  }
  return { actor, sql, providerRole };
}


const providerApprovalRequestInput = z.object({
  reason: z.string().trim().max(2000).default(""),
});
const providerApprovalReviewInput = z.object({
  organizationId: z.string().uuid(),
  decision: z.enum(["APPROVED", "REJECTED", "SUSPENDED"]),
  reason: z.string().trim().min(1).max(2000),
});

export const requestProductionServicesProviderApproval = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(providerApprovalRequestInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, sql, providerRole } = await requireProviderScope(context.userId, ["OWNER", "ADMIN"]);
    if (providerRole === "ADMIN") {
      throw new Error("Only the Studio Owner may submit or renew the Production Services provider approval request");
    }
    const result = await sql.transaction(async (tx) => {
      const [row] = await tx<{ status: string }>`
        insert into public.bridge_service_provider_approvals (
          organization_id, status, requested_by, requested_at, reviewed_by, reviewed_at, review_reason, updated_at
        ) values (${actor.organizationId}::uuid, 'PENDING', ${actor.userId}, now(), null, null, null, now())
        on conflict (organization_id) do update
          set status = 'PENDING', requested_by = excluded.requested_by,
              requested_at = now(), reviewed_by = null, reviewed_at = null,
              review_reason = null, updated_at = now()
          where public.bridge_service_provider_approvals.status in ('REJECTED','SUSPENDED')
        returning status
      `;
      if (!row) {
        const [current] = await tx<{ status: string }>`
          select status from public.bridge_service_provider_approvals
          where organization_id = ${actor.organizationId}::uuid
        `;
        return current?.status ?? "NOT_SUBMITTED";
      }
      await tx`
        insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'service.provider_approval.requested', 'bridge_organization',
          ${actor.organizationId}, ${JSON.stringify({ reason: data.reason.slice(0, 2000) })}::jsonb)
      `;
      return row.status;
    });
    return { status: result };
  });

export const getProductionServicesProviderApprovalQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.emailVerified || actor.internalRole !== "super_admin") {
      throw new Error("Only a verified Crayons Bridge Super Admin may review provider approvals");
    }
    const sql = await getSql();
    return sql<{
      organization_id: string; legal_name: string; status: string;
      requested_by: string; requested_at: string | Date; reviewed_by: string | null;
      reviewed_at: string | Date | null; review_reason: string | null;
    }>`
      select a.organization_id, o.legal_name, a.status, a.requested_by,
        a.requested_at, a.reviewed_by, a.reviewed_at, a.review_reason
      from public.bridge_service_provider_approvals a
      join public.bridge_organizations o on o.id = a.organization_id
      order by case a.status when 'PENDING' then 0 when 'APPROVED' then 1 else 2 end,
        a.requested_at desc
      limit 200
    `;
  });

export const reviewProductionServicesProviderApproval = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(providerApprovalReviewInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.emailVerified || actor.internalRole !== "super_admin") {
      throw new Error("Only a verified Crayons Bridge Super Admin may approve, reject or suspend providers");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [organization] = await tx<{ id: string; status: string }>`
        select id, status from public.bridge_organizations
        where id = ${data.organizationId}::uuid for update
      `;
      if (!organization || organization.status !== "active") {
        throw new Error("Only an existing active Studio organisation can be approved");
      }
      const [approval] = await tx<{ status: string }>`
        insert into public.bridge_service_provider_approvals (
          organization_id, status, requested_by, requested_at, reviewed_by, reviewed_at, review_reason, updated_at
        ) values (
          ${data.organizationId}::uuid, ${data.decision}, ${actor.userId}, now(),
          ${actor.userId}, now(), ${data.reason}, now()
        )
        on conflict (organization_id) do update set
          status = excluded.status, reviewed_by = excluded.reviewed_by,
          reviewed_at = now(), review_reason = excluded.review_reason, updated_at = now()
        returning status
      `;
      await tx`
        insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'service.provider_approval.reviewed', 'bridge_organization',
          ${data.organizationId}, ${JSON.stringify({ decision: data.decision, reason: data.reason })}::jsonb)
      `;
      return { organizationId: data.organizationId, status: approval.status };
    });
  });

export const getProductionServicesProviderContext = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const { actor, providerRole, sql } = await requireProviderScope(context.userId, [
      "OWNER", "ADMIN", "EQUIPMENT_MANAGER", "DIT_OPERATOR", "STAFF",
    ]);
    const approval = await sql<{ status: string }>`
      select status from public.bridge_service_provider_approvals
      where organization_id = ${actor.organizationId}::uuid limit 1
    `;
    const providerApprovalStatus = approval[0]?.status ?? "NOT_SUBMITTED";
    return {
      organizationId: actor.organizationId,
      providerRole,
      providerApprovalStatus,
      canPublishListings: providerApprovalStatus === "APPROVED",
      canViewInventory: ["OWNER", "ADMIN", "EQUIPMENT_MANAGER"].includes(providerRole),
      canViewBookings: ["OWNER", "ADMIN", "EQUIPMENT_MANAGER", "STAFF"].includes(providerRole),
      canManageInventory: ["OWNER", "ADMIN"].includes(providerRole),
      canManageTeam: ["OWNER", "ADMIN"].includes(providerRole),
      canManageBookings: ["OWNER", "ADMIN"].includes(providerRole),
    };
  });

export const requestProductionEquipmentPhotoUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(equipmentPhotoInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, sql } = await requireProviderScope(context.userId, ["OWNER", "ADMIN"]);
    const equipment = await sql<{ id: string }>`
      select id from public.bridge_service_equipment
      where id = ${data.equipmentId}::uuid and provider_organization_id = ${actor.organizationId}::uuid
      limit 1
    `;
    if (!equipment[0]) throw new Error("Equipment was not found in your Studio organisation");
    const safeName = data.filename.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80);
    const objectKey = `bridge-production-services/${actor.organizationId}/${data.equipmentId}/${randomUUID()}-${safeName}`;
    const { signUpload } = await import("./oci-object-storage.server");
    const signed = await signUpload({ key: objectKey, contentType: data.contentType, expiresIn: 900 });
    return { ...signed, objectKey, expectedByteSize: data.byteSize };
  });

export const confirmProductionEquipmentPhotoUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(confirmEquipmentPhotoInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, sql } = await requireProviderScope(context.userId, ["OWNER", "ADMIN"]);
    const prefix = `bridge-production-services/${actor.organizationId}/${data.equipmentId}/`;
    if (!data.objectKey.startsWith(prefix)) throw new Error("Photo object does not belong to this provider equipment");
    const equipment = await sql<{ id: string }>`
      select id from public.bridge_service_equipment
      where id = ${data.equipmentId}::uuid and provider_organization_id = ${actor.organizationId}::uuid
      limit 1
    `;
    if (!equipment[0]) throw new Error("Equipment was not found in your Studio organisation");
    const { verifyObject } = await import("./oci-object-storage.server");
    const verified = await verifyObject(data.objectKey, data.contentType);
    if (verified.byteSize !== data.byteSize) throw new Error("Uploaded photo size does not match the declared file size");
    const id = randomUUID();
    await sql.transaction(async (tx) => {
      const count = await tx<{ count: number }>`
        select count(*)::int as count from public.bridge_service_equipment_photos
        where equipment_id = ${data.equipmentId}::uuid
      `;
      await tx`
        insert into public.bridge_service_equipment_photos (
          id, equipment_id, object_key, content_type, byte_size, display_order, created_by
        ) values (
          ${id}::uuid, ${data.equipmentId}::uuid, ${data.objectKey}, ${data.contentType},
          ${verified.byteSize}, ${Number(count[0]?.count ?? 0)}, ${actor.userId}
        )
      `;
      await tx`
        insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'service.equipment_photo.verified', 'bridge_service_equipment',
          ${data.equipmentId}, ${JSON.stringify({ organizationId: actor.organizationId, photoId: id, byteSize: verified.byteSize, contentType: data.contentType })}::jsonb)
      `;
    });
    return { photoId: id, verified: true };
  });

export const getMyProductionEquipment = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const { actor, sql } = await requireProviderScope(context.userId, ["OWNER", "ADMIN", "EQUIPMENT_MANAGER"]);
    const rows = await sql<{
      id: string; category: string; brand: string; model: string; description: string;
      mount: string | null; specifications: string; quantity: number;
      currency: string; rental_rate_paise: number | null; rental_rate_unit: string;
      listing_status: string; operational_status: string; created_at: string | Date;
      photo_object_key: string | null;
    }>`
      select e.id, e.category, e.brand, e.model, e.description, e.mount, e.specifications::text as specifications, e.quantity,
        e.currency, e.rental_rate_paise, e.rental_rate_unit, e.listing_status, e.operational_status, e.created_at,
        (select p.object_key from public.bridge_service_equipment_photos p where p.equipment_id = e.id order by p.display_order, p.created_at limit 1) as photo_object_key
      from public.bridge_service_equipment e
      where e.provider_organization_id = ${actor.organizationId}::uuid
      order by e.created_at desc limit 200
    `;
    const { signDownload } = await import("./oci-object-storage.server");
    return Promise.all(rows.map(async ({ photo_object_key, ...row }) => ({
      ...row,
      photo_url: photo_object_key ? (await signDownload({ key: photo_object_key, expiresIn: 300 })).url : null,
    })));
  });

export const getProviderProductionServiceBookings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const { actor, sql, providerRole } = await requireProviderScope(context.userId, ["OWNER", "ADMIN", "EQUIPMENT_MANAGER", "STAFF"]);
    if (!["OWNER", "ADMIN"].includes(providerRole)) {
      const rows = await sql<{
        id: string; booking_number: string; brand: string; model: string;
        shoot_location: string; start_at: string | Date; end_at: string | Date;
        quantity: number; status: string; customer_account_type: string;
      }>`
        select b.id, b.booking_number, e.brand, e.model, b.shoot_location,
          b.start_at, b.end_at, b.quantity, b.status, b.customer_account_type
        from public.bridge_service_booking_assignments a
        join public.bridge_service_bookings b on b.id = a.booking_id
          and b.provider_organization_id = a.provider_organization_id
        join public.bridge_service_equipment e on e.id = b.equipment_id
        where a.provider_organization_id = ${actor.organizationId}::uuid
          and a.assigned_user_id = ${actor.userId} and a.revoked_at is null
        order by b.start_at asc limit 100
      `;
      return rows.map((row) => ({ ...row, can_decide: false, can_fulfill: providerRole === "EQUIPMENT_MANAGER" }));
    }
    const rows = await sql<{
      id: string; booking_number: string; brand: string; model: string;
      shoot_location: string; start_at: string | Date; end_at: string | Date;
      quantity: number; status: string; customer_account_type: string;
    }>`
      select b.id, b.booking_number, e.brand, e.model, b.shoot_location,
        b.start_at, b.end_at, b.quantity, b.status, b.customer_account_type
      from public.bridge_service_bookings b
      join public.bridge_service_equipment e on e.id = b.equipment_id
      where b.provider_organization_id = ${actor.organizationId}::uuid
      order by b.created_at desc limit 100
    `;
    return rows.map((row) => ({ ...row, can_decide: true, can_fulfill: true }));
  });

export const grantProductionServiceProviderRole = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(providerRoleInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, sql, providerRole } = await requireProviderScope(context.userId, ["OWNER", "ADMIN"]);
    if (providerRole === "ADMIN" && !["EQUIPMENT_MANAGER", "STAFF"].includes(data.role)) {
      throw new Error("Studio Admin may grant only Equipment Manager or Staff access");
    }
    const target = await sql<{ user_id: string; account_type: string; organization_id: string | null }>`
      select user_id, account_type, organization_id
      from public.bridge_profiles
      where user_id = ${data.userId}
      limit 1
    `;
    if (!target[0] || target[0].account_type !== "studio" || target[0].organization_id !== actor.organizationId) {
      throw new Error("The invited staff member must already belong to this same Studio organisation");
    }
    const membership = await sql<{ status: string }>`
      select status from public.bridge_organization_memberships
      where organization_id = ${actor.organizationId} and user_id = ${data.userId}
      limit 1
    `;
    if (membership[0]?.status !== "active") throw new Error("An active Studio membership is required before provider access can be granted");
    await sql.transaction(async (tx) => {
      await tx`
        insert into public.bridge_service_provider_roles (
          organization_id, user_id, provider_role, granted_by, revoked_at
        ) values (${actor.organizationId}::uuid, ${data.userId}, ${data.role}, ${actor.userId}, null)
        on conflict (organization_id, user_id, provider_role)
        do update set granted_by = excluded.granted_by, granted_at = now(), revoked_at = null
      `;
      await tx`
        insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'service.provider_role.granted', 'bridge_service_provider_role',
          ${data.userId}, ${JSON.stringify({ organizationId: actor.organizationId, role: data.role })}::jsonb)
      `;
    });
    return { userId: data.userId, role: data.role, status: "ACTIVE" };
  });

export const revokeProductionServiceProviderRole = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(providerRoleInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, sql, providerRole } = await requireProviderScope(context.userId, ["OWNER", "ADMIN"]);
    if (providerRole === "ADMIN" && !["EQUIPMENT_MANAGER", "STAFF"].includes(data.role)) {
      throw new Error("Studio Admin may revoke only Equipment Manager or Staff access");
    }
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{ user_id: string }>`
        update public.bridge_service_provider_roles
        set revoked_at = now()
        where organization_id = ${actor.organizationId}::uuid
          and user_id = ${data.userId}
          and provider_role = ${data.role}
          and revoked_at is null
        returning user_id
      `;
      if (rows.length) {
        await tx`
          insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
          values (${actor.userId}, 'service.provider_role.revoked', 'bridge_service_provider_role',
            ${data.userId}, ${JSON.stringify({ organizationId: actor.organizationId, role: data.role })}::jsonb)
        `;
      }
      return rows.length > 0;
    });
    return { userId: data.userId, role: data.role, revoked: result };
  });

export const createProductionEquipment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(equipmentInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, sql } = await requireProviderScope(context.userId, ["OWNER", "ADMIN"]);
    // Equipment Managers may update availability only; creation and commercial
    // listing details remain under Studio Owner/Admin control.
    const id = randomUUID();
    await sql.transaction(async (tx) => {
      await tx`
        insert into public.bridge_service_equipment (
          id, provider_organization_id, created_by, updated_by, category,
          brand, model, description, mount, specifications, quantity, currency,
          rental_rate_paise, rental_rate_unit
        ) values (
          ${id}::uuid, ${actor.organizationId}::uuid, ${actor.userId}, ${actor.userId},
          ${data.category}, ${data.brand}, ${data.model}, ${data.description},
          ${data.mount}, ${JSON.stringify(data.specifications)}::jsonb, ${data.quantity},
          ${data.currency}, ${data.rentalRatePaise}, ${data.rentalRateUnit}
        )
      `;
      await tx`
        insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'service.equipment.created', 'bridge_service_equipment',
          ${id}, ${JSON.stringify({ organizationId: actor.organizationId, category: data.category })}::jsonb)
      `;
    });
    return { equipmentId: id, listingStatus: "DRAFT" };
  });

export const updateProductionEquipment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(equipmentUpdateInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, sql, providerRole } = await requireProviderScope(context.userId, ["OWNER", "ADMIN", "EQUIPMENT_MANAGER"]);
    if (providerRole === "EQUIPMENT_MANAGER") {
      // Equipment Managers may change availability only. Do not accept edits to
      // pricing, model/specifications, quantity, or listing publication state.
      const rows = await sql.transaction(async (tx) => {
        const updated = await tx<{ id: string }>`
          update public.bridge_service_equipment
          set operational_status = ${data.operationalStatus},
            updated_by = ${actor.userId}, updated_at = now()
          where id = ${data.equipmentId}::uuid
            and provider_organization_id = ${actor.organizationId}::uuid
          returning id
        `;
        if (!updated[0]) throw new Error("Equipment was not found in your Studio organisation");
        await tx`
          insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
          values (${actor.userId}, 'service.equipment.availability_updated', 'bridge_service_equipment',
            ${data.equipmentId}, ${JSON.stringify({ organizationId: actor.organizationId, operationalStatus: data.operationalStatus })}::jsonb)
        `;
        return updated;
      });
      return { equipmentId: rows[0].id, updated: true, scope: "AVAILABILITY_ONLY" };
    }
    if (data.listingStatus === "PUBLISHED") {
      const providerOrganizationId = actor.organizationId;
      if (!providerOrganizationId) {
        throw new Error("An active Studio organisation is required to publish equipment");
      }
      await requireApprovedProductionServiceProvider(sql, providerOrganizationId);
    }
    const rows = await sql.transaction(async (tx) => {
      const updated = await tx<{ id: string }>`
        update public.bridge_service_equipment
        set category = ${data.category}, brand = ${data.brand}, model = ${data.model},
          description = ${data.description}, mount = ${data.mount},
          specifications = ${JSON.stringify(data.specifications)}::jsonb,
          quantity = ${data.quantity}, currency = ${data.currency},
          rental_rate_paise = ${data.rentalRatePaise}, rental_rate_unit = ${data.rentalRateUnit},
          listing_status = ${data.listingStatus}, operational_status = ${data.operationalStatus},
          updated_by = ${actor.userId}, updated_at = now()
        where id = ${data.equipmentId}::uuid
          and provider_organization_id = ${actor.organizationId}::uuid
        returning id
      `;
      if (!updated[0]) throw new Error("Equipment was not found in your Studio organisation");
      await tx`
        insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'service.equipment.updated', 'bridge_service_equipment',
          ${data.equipmentId}, ${JSON.stringify({ organizationId: actor.organizationId, listingStatus: data.listingStatus, operationalStatus: data.operationalStatus })}::jsonb)
      `;
      return updated;
    });
    return { equipmentId: rows[0].id, updated: true };
  });



const bookingAssignmentInput = z.object({
  bookingId: z.string().uuid(),
  userId: z.string().trim().min(1).max(160),
});

export const assignProductionServiceBooking = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(bookingAssignmentInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, sql } = await requireProviderScope(context.userId, ["OWNER", "ADMIN"]);
    const target = await sql<{ user_id: string; account_type: string }>`
      select user_id, account_type from public.bridge_profiles
      where user_id = ${data.userId} and account_type = 'studio' limit 1
    `;
    if (!target[0]) throw new Error("Assigned staff must be an existing Studio account");
    const membership = await sql<{ status: string }>`
      select status from public.bridge_organization_memberships
      where organization_id = ${actor.organizationId}::uuid and user_id = ${data.userId}
      limit 1
    `;
    if (membership[0]?.status !== "active") throw new Error("Assigned staff must have active membership in this Studio");
    const grants = await sql<{ provider_role: string }>`
      select provider_role from public.bridge_service_provider_roles
      where organization_id = ${actor.organizationId}::uuid
        and user_id = ${data.userId} and revoked_at is null
    `;
    if (!grants.some((g) => ["EQUIPMENT_MANAGER", "STAFF"].includes(g.provider_role))) {
      throw new Error("Assign only staff with an active Equipment Manager or Staff provider role");
    }
    await sql.transaction(async (tx) => {
      const booking = await tx<{ id: string }>`
        select id from public.bridge_service_bookings
        where id = ${data.bookingId}::uuid
          and provider_organization_id = ${actor.organizationId}::uuid
        for update
      `;
      if (!booking[0]) throw new Error("Booking was not found in your Studio organisation");
      await tx`
        insert into public.bridge_service_booking_assignments (
          booking_id, provider_organization_id, assigned_user_id, assigned_by
        ) values (${data.bookingId}::uuid, ${actor.organizationId}::uuid, ${data.userId}, ${actor.userId})
        on conflict (booking_id, assigned_user_id) where revoked_at is null do nothing
      `;
      await tx`
        insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'service.booking.assigned', 'bridge_service_booking',
          ${data.bookingId}, ${JSON.stringify({ organizationId: actor.organizationId, assignedUserId: data.userId })}::jsonb)
      `;
    });
    return { bookingId: data.bookingId, assignedUserId: data.userId, status: "ASSIGNED" as const };
  });

export const getMyAssignedProductionServiceBookings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const { actor, sql } = await requireProviderScope(context.userId, ["EQUIPMENT_MANAGER", "STAFF"]);
    return sql<{
      id: string; booking_number: string; brand: string; model: string;
      shoot_location: string; start_at: string | Date; end_at: string | Date;
      quantity: number; status: string;
    }>`
      select b.id, b.booking_number, e.brand, e.model, b.shoot_location,
        b.start_at, b.end_at, b.quantity, b.status
      from public.bridge_service_booking_assignments a
      join public.bridge_service_bookings b on b.id = a.booking_id
        and b.provider_organization_id = a.provider_organization_id
      join public.bridge_service_equipment e on e.id = b.equipment_id
      where a.provider_organization_id = ${actor.organizationId}::uuid
        and a.assigned_user_id = ${actor.userId}
        and a.revoked_at is null
      order by b.start_at asc limit 100
    `;
  });

const providerBookingTransitionInput = z.object({
  bookingId: z.string().uuid(),
  action: z.enum(["ACCEPT", "REJECT", "CONFIRM", "READY_FOR_PICKUP", "HAND_OVER", "MARK_RETURN_PENDING", "MARK_RETURNED", "COMPLETE"]),
  providerNote: z.string().trim().max(2000).default(""),
  quotedAmountPaise: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
});

export const transitionProductionServiceBooking = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(providerBookingTransitionInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const { actor, sql, providerRole } = await requireProviderScope(context.userId, ["OWNER", "ADMIN", "EQUIPMENT_MANAGER"]);
    if (providerRole === "EQUIPMENT_MANAGER") {
      const assigned = await sql<{ id: string }>`
        select a.booking_id as id
        from public.bridge_service_booking_assignments a
        where a.booking_id = ${data.bookingId}::uuid
          and a.provider_organization_id = ${actor.organizationId}::uuid
          and a.assigned_user_id = ${actor.userId}
          and a.revoked_at is null
        limit 1
      `;
      if (!assigned[0]) throw new Error("This booking has not been assigned to you");
      if (["ACCEPT", "REJECT", "CONFIRM"].includes(data.action)) {
        throw new Error("Only the Studio Owner or Admin may accept, reject or confirm a booking");
      }
    }
    if (providerRole === "STAFF") {
      throw new Error("Staff booking operations are read-only until specific fulfilment permissions are granted");
    }
    const nextStatus: Record<typeof data.action, string> = {
      ACCEPT: "ACCEPTED",
      REJECT: "REJECTED",
      CONFIRM: "CONFIRMED",
      READY_FOR_PICKUP: "READY_FOR_PICKUP",
      HAND_OVER: "HANDED_OVER",
      MARK_RETURN_PENDING: "RETURN_PENDING",
      MARK_RETURNED: "RETURNED",
      COMPLETE: "COMPLETED",
    };
    const allowedFrom: Record<typeof data.action, string[]> = {
      ACCEPT: ["REQUESTED"],
      REJECT: ["REQUESTED"],
      CONFIRM: ["ACCEPTED"],
      READY_FOR_PICKUP: ["CONFIRMED"],
      HAND_OVER: ["READY_FOR_PICKUP"],
      MARK_RETURN_PENDING: ["HANDED_OVER"],
      MARK_RETURNED: ["RETURN_PENDING"],
      COMPLETE: ["RETURNED"],
    };
    return sql.transaction(async (tx) => {
      const [booking] = await tx<{
        id: string;
        status: string;
        provider_organization_id: string;
      }>`
        select id, status, provider_organization_id
        from public.bridge_service_bookings
        where id = ${data.bookingId}::uuid
          and provider_organization_id = ${actor.organizationId}::uuid
        for update
      `;
      if (!booking) throw new Error("Booking was not found in your Studio organisation");
      if (!allowedFrom[data.action].includes(booking.status)) {
        throw new Error(`Booking cannot move from ${booking.status} to ${nextStatus[data.action]}`);
      }
      const confirmedAt = data.action === "CONFIRM" ? new Date() : null;
      const returnedAt = data.action === "MARK_RETURNED" ? new Date() : null;
      const [updated] = await tx<{ id: string; status: string }>`
        update public.bridge_service_bookings
        set status = ${nextStatus[data.action]},
          provider_note = case when ${data.providerNote} = '' then provider_note else ${data.providerNote} end,
          quoted_amount_paise = case
            when ${data.quotedAmountPaise ?? null}::bigint is null then quoted_amount_paise
            else ${data.quotedAmountPaise ?? null}::bigint
          end,
          confirmed_at = coalesce(${confirmedAt}::timestamptz, confirmed_at),
          returned_at = coalesce(${returnedAt}::timestamptz, returned_at),
          updated_at = now()
        where id = ${booking.id}::uuid
        returning id, status
      `;
      await tx`
        insert into public.bridge_service_booking_events (
          booking_id, from_status, to_status, actor_user_id, note
        ) values (
          ${booking.id}::uuid, ${booking.status}, ${updated.status}, ${actor.userId},
          nullif(${data.providerNote}, '')
        )
      `;
      await tx`
        insert into public.bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (
          ${actor.userId}, 'service.booking.transitioned', 'bridge_service_booking',
          ${booking.id}, ${JSON.stringify({
            organizationId: actor.organizationId,
            action: data.action,
            fromStatus: booking.status,
            toStatus: updated.status,
            quotedAmountPaise: data.quotedAmountPaise ?? null,
          })}::jsonb
        )
      `;
      return updated;
    });
  });
