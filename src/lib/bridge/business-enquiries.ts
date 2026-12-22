import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware, optionalAuthMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { loadActor, requireVerifiedActor } from "./session";
import { canAccessAdminWorkstations, hasPermission } from "./rbac";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

const enquirySchema = z.object({
  category: z.enum(["PRODUCER", "STUDIO", "BUYER", "DISTRIBUTOR", "OTHER"]),
  enquiryType: z.enum([
    "FILM_SUBMISSION", "BUYER_ACCESS", "FILM_LICENSING",
    "MEDIA_SERVICES", "MEDIA_STORAGE", "DISTRIBUTION_PARTNERSHIP", "OTHER",
  ]),
  contactName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  companyName: z.string().trim().max(160).optional().default(""),
  phone: z.string().trim().max(40).optional().default(""),
  country: z.string().trim().min(2).max(80).default("India"),
  message: z.string().trim().min(20).max(3000),
  website: z.string().max(200).optional().default(""),
});

const enquiryStatus = z.enum(["NEW", "IN_REVIEW", "QUALIFIED", "CLOSED"]);

async function requireServiceReadinessViewer(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canAccessAdminWorkstations(actor) && !hasPermission(actor, "finance.read")) {
    throw new Error("Finance or Admin access required");
  }
  return actor;
}

async function requireEnquiryAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canAccessAdminWorkstations(actor)) throw new Error("Admin access required");
  return actor;
}

/**
 * Public intake is same-origin only, validated, honeypot-protected and
 * email-rate-limited. Signed-in submitters are linked to their verified
 * account (submitter_user_id) so Admin sees who really sent it; the typed
 * contact fields stay editable and are still validated as submitted.
 * Guests (or an expired session) submit with a null submitter, as before.
 */
export const submitBusinessEnquiry = createServerFn({ method: "POST" })
  .middleware([optionalAuthMiddleware])
  .validator(enquirySchema)
  .handler(async ({ context, data }) => {
    if (data.website.trim()) return { ok: true, id: null };
    const submitter = context.userId
      ? await loadActor(context.userId).catch(() => null)
      : null;

    const email = data.email.toLowerCase();
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${email}))`;
      const recent = await tx<{ count: number }>`
        select count(*)::int as count
        from bridge_business_enquiries
        where lower(email) = ${email}
          and created_at > now() - interval '30 minutes'
      `;
      if ((recent[0]?.count ?? 0) >= 3) {
        throw new Error("Please wait before sending another enquiry.");
      }
      const id = crypto.randomUUID();
      await tx`
        insert into bridge_business_enquiries (
          id, category, enquiry_type, contact_name, email, company_name,
          phone, country, message, source, status, submitter_user_id,
          created_at, updated_at
        ) values (
          ${id}, ${data.category}, ${data.enquiryType}, ${data.contactName},
          ${email}, ${data.companyName}, ${data.phone || null},
          ${data.country}, ${data.message}, 'bridge_public_website',
          'NEW', ${submitter?.userId ?? null}, now(), now()
        )
      `;
      return { ok: true, id };
    });
  });

export const listBusinessEnquiries = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireEnquiryAdmin(context.userId);
    const sql = await getSql();
    const [enquiries, assignees] = await Promise.all([
      sql`
        select e.id, e.category, e.enquiry_type, e.contact_name, e.email,
          e.company_name, e.phone, e.country, e.message, e.source, e.status,
          e.assigned_to, e.admin_notes, e.created_at, e.updated_at,
          e.reviewed_at, e.reviewed_by, p.display_name as assigned_name
        from bridge_business_enquiries e
        left join bridge_profiles p on p.user_id = e.assigned_to
        order by e.created_at desc limit 250
      `,
      sql`
        select user_id, display_name, email, internal_role
        from bridge_profiles
        where internal_role is not null and email_verified = true
        order by display_name asc
      `,
    ]);
    return JSON.parse(JSON.stringify({ enquiries, assignees, actorRole: actor.internalRole }));
  });

const updateEnquirySchema = z.object({
  id: z.string().uuid(),
  status: enquiryStatus,
  assignedTo: z.string().trim().max(160).nullable(),
  adminNotes: z.string().trim().max(4000),
});

export const updateBusinessEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateEnquirySchema)
  .handler(async ({ context, data }) => {
    const actor = await requireEnquiryAdmin(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const current = await tx<{ id: string; status: string }>`
        select id, status from bridge_business_enquiries where id = ${data.id} for update
      `;
      if (!current[0]) throw new Error("Enquiry not found");
      if (data.assignedTo) {
        const assignee = await tx<{ user_id: string }>`
          select user_id from bridge_profiles
          where user_id = ${data.assignedTo}
            and internal_role is not null and email_verified = true limit 1
        `;
        if (!assignee[0]) throw new Error("Assignee must be a verified internal Bridge user");
      }
      const updated = await tx`
        update bridge_business_enquiries
        set status = ${data.status},
            assigned_to = ${data.assignedTo},
            admin_notes = ${data.adminNotes || null},
            reviewed_by = case when ${data.status} in ('QUALIFIED', 'CLOSED') then ${actor.userId} else reviewed_by end,
            reviewed_at = case when ${data.status} in ('QUALIFIED', 'CLOSED') then now() else reviewed_at end,
            updated_at = now()
        where id = ${data.id}
        returning id, status, assigned_to, admin_notes, updated_at, reviewed_at, reviewed_by
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "business_enquiry.updated",
        entityType: "bridge_business_enquiry",
        entityId: data.id,
        metadata: { fromStatus: current[0].status, toStatus: data.status, assigned: Boolean(data.assignedTo) },
      }, tx);
      return JSON.parse(JSON.stringify(updated[0]));
    });
  });

export const listServiceReadiness = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireServiceReadinessViewer(context.userId);
    const sql = await getSql();
    const services = await sql`
      select c.code, case when c.code='RIGHTS_DOCS' then 'Rights Document Administration' else c.name end as name, c.category, c.classification, c.pricing_method,
        c.unit_label, c.customer_visible, c.active, c.fulfillment_status,
        c.fulfillment_note, c.availability_verified_at, c.availability_verified_by,
        r.currency, r.base_price_paise, r.minimum_price_paise,
        r.cost_basis_paise, r.target_margin_percent, r.version,
        r.effective_from, r.effective_to, r.source_note
      from bridge_service_catalog c
      left join lateral (
        select currency, base_price_paise, minimum_price_paise,
          cost_basis_paise, target_margin_percent, version,
          effective_from, effective_to, source_note
        from bridge_service_rates
        where service_code = c.code and active = true
          and effective_from <= now() and (effective_to is null or effective_to > now())
        order by effective_from desc, version desc limit 1
      ) r on true
      where c.active = true and c.customer_visible = true
        and c.code not in ('RIGHTS_VERIFY','RIGHTS_COT','RIGHTS_TERRITORY','RIGHTS_WINDOW','RIGHTS_EXCLUSIVITY','RIGHTS_REREVIEW')
      order by c.category, c.name
    `;
    const [taxRates, taxEvidenceSchema] = await Promise.all([
      sql`
        select id, currency, rate_percent,
          to_jsonb(bridge_tax_rates)->>'service_code' as service_code,
          to_jsonb(bridge_tax_rates)->>'version' as version,
          to_jsonb(bridge_tax_rates)->>'tax_treatment_reference' as tax_treatment_reference,
          effective_from, effective_to
        from bridge_tax_rates
        where active = true and effective_from <= now()
          and (effective_to is null or effective_to > now())
        order by effective_from desc
      `,
      sql`
        select exists(
          select 1 from information_schema.columns
          where table_schema = 'public'
            and table_name = 'bridge_tax_rates'
            and column_name in ('tax_treatment_reference', 'service_code', 'version')
          group by table_name
          having count(distinct column_name) = 3
        ) as ready
      `,
    ]);
    return JSON.parse(JSON.stringify({ services, taxRates, taxEvidenceSchemaReady: Boolean(taxEvidenceSchema[0]?.ready) }));
  });

const availabilitySchema = z.object({
  serviceCode: z.string().trim().min(2).max(100),
  status: z.enum(["UNVERIFIED", "AVAILABLE", "LIMITED", "PAUSED"]),
  note: z.string().trim().max(1000),
});

export const updateServiceAvailability = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(availabilitySchema)
  .handler(async ({ context, data }) => {
    const actor = await requireEnquiryAdmin(context.userId);
    if (data.status !== "UNVERIFIED" && data.note.length < 10) {
      throw new Error("Add a verification note of at least 10 characters.");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx`
        update bridge_service_catalog
        set fulfillment_status = ${data.status},
            fulfillment_note = ${data.note || ""},
            availability_verified_at = case when ${data.status} = 'UNVERIFIED' then null else now() end,
            availability_verified_by = case when ${data.status} = 'UNVERIFIED' then null else ${actor.userId} end,
            updated_at = now()
        where code = ${data.serviceCode} and active = true
        returning code, fulfillment_status, fulfillment_note, availability_verified_at
      `;
      if (!rows[0]) throw new Error("Active service was not found.");
      await writeAudit({
        actorUserId: actor.userId,
        action: "service.fulfillment_status_updated",
        entityType: "bridge_service_catalog",
        entityId: data.serviceCode,
        metadata: { status: data.status },
      }, tx);
      return JSON.parse(JSON.stringify(rows[0]));
    });
  });
