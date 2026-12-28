import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import {
  ENTITY_TYPES,
  ORGANIZATION_DOCUMENT_TYPES,
  agreementPartyBlock,
  billingHeader,
  canEditOrganizationProfile,
  canViewOrganizationProfile,
  isValidGstin,
  isValidPan,
  maskGstin,
  maskPan,
  maskTail,
  normalizeAccountNumber,
  normalizeGstin,
  normalizeIfsc,
  normalizePan,
  organizationCompleteness,
  organizationWorkflowSteps,
  requiredOrganizationDocuments,
  validateOrganizationProfile,
  type EntityType,
  type OrganizationAssociation,
  type OrganizationProfileRecord,
} from "./organization-profile";

// Organisation / billing profile server functions.
//
// Privacy rules enforced here, server-side, on every call:
// - Only the account owner (creator/studio/cinema owner) and Super Admin may
//   edit; owner + admin/finance/Super Admin may view. Buyers, investors,
//   other creators and the public never see this data.
// - PAN, GSTIN, bank account and UPI are returned masked only. Full values
//   exist solely in the database (RLS deny-all for anon/authenticated) and
//   in the billing header returned to owner/finance for tax documents.
// - Payout bank changes need explicit re-confirmation, write an audit
//   record (masked) and notify every Super Admin.
// - KYC documents live in private object storage; signed download is issued
//   only to the owner or Super Admin, short-lived.

const MIGRATION_HINT =
  "Organisation profile is not enabled yet: migration 20261219113000_bridge_organization_billing_profile.sql must be applied first.";

function isMissingTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /bridge_organization_(profiles|documents)/.test(message) &&
    /(does not exist|relation|undefined_table|42P01)/i.test(message);
}

type ProfileRow = {
  user_id: string;
  organization_id: string | null;
  banner_name: string | null;
  entity_type: string | null;
  legal_name: string | null;
  signatory_name: string | null;
  signatory_role: string | null;
  registered_address: string | null;
  state: string | null;
  pin_code: string | null;
  phone: string | null;
  billing_email: string | null;
  gst_registered: boolean;
  gstin: string | null;
  pan: string | null;
  registration_number: string | null;
  payout_account_holder: string | null;
  payout_account_number: string | null;
  payout_ifsc: string | null;
  payout_bank_name: string | null;
  payout_branch: string | null;
  payout_upi: string | null;
  verification_status: string;
  updated_at: string | Date | null;
};

function toRecord(row: ProfileRow | undefined): OrganizationProfileRecord | null {
  if (!row) return null;
  return {
    organizationId: row.organization_id,
    bannerName: row.banner_name,
    entityType: (row.entity_type as EntityType | null) ?? null,
    legalName: row.legal_name,
    signatoryName: row.signatory_name,
    signatoryRole: row.signatory_role,
    registeredAddress: row.registered_address,
    state: row.state,
    pinCode: row.pin_code,
    phone: row.phone,
    billingEmail: row.billing_email,
    gstRegistered: Boolean(row.gst_registered),
    gstinMasked: maskGstin(row.gstin),
    panMasked: maskPan(row.pan),
    registrationNumber: row.registration_number,
    payoutAccountHolder: row.payout_account_holder,
    payoutAccountNumberMasked: maskTail(row.payout_account_number),
    payoutIfsc: row.payout_ifsc,
    payoutBankName: row.payout_bank_name,
    payoutBranch: row.payout_branch,
    payoutUpiMasked: row.payout_upi ? maskTail(row.payout_upi.split("@")[0], 2) + "@" + (row.payout_upi.split("@")[1] ?? "") : null,
    verificationStatus: (row.verification_status as OrganizationProfileRecord["verificationStatus"]) ?? "not_submitted",
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

async function loadRow(sql: Sql, userId: string): Promise<ProfileRow | undefined> {
  const rows = await sql<ProfileRow>`
    select * from bridge_organization_profiles where user_id = ${userId} limit 1`;
  return rows[0];
}

type DocumentRow = {
  id: string;
  user_id: string;
  document_type: string;
  file_name: string;
  content_type: string;
  byte_size: number | string | null;
  status: string;
  review_note: string | null;
  reviewed_at: string | Date | null;
  created_at: string | Date;
};

function toDocument(row: DocumentRow) {
  return {
    id: row.id,
    documentType: row.document_type,
    fileName: row.file_name,
    contentType: row.content_type,
    byteSize: row.byte_size == null ? null : Number(row.byte_size),
    status: row.status,
    reviewNote: row.review_note,
    reviewedAt: row.reviewed_at instanceof Date ? row.reviewed_at.toISOString() : row.reviewed_at,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

async function loadOrganizationAssociation(
  sql: Sql,
  userId: string,
): Promise<OrganizationAssociation | null> {
  try {
    const rows = await sql<{ organization_id: string; legal_name: string; status: string }>`
      select m.organization_id::text as organization_id, o.legal_name, m.status
      from bridge_organization_memberships m
      join bridge_organizations o on o.id = m.organization_id and o.status = 'active'
      where m.user_id = ${userId}
        and m.membership_role = 'owner'
        and m.status in ('invited', 'active')
      order by m.created_at asc
      limit 1`;
    const row = rows[0];
    if (!row) return null;
    return {
      organizationId: row.organization_id,
      legalName: row.legal_name,
      role: "owner",
      status: row.status as "invited" | "active",
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/bridge_organization(s|_memberships)/.test(message) &&
        /(does not exist|relation|undefined_table|42P01)/i.test(message)) return null;
    throw error;
  }
}

async function notifySuperAdmins(
  sql: Sql,
  opts: { eventKey: string; title: string; message: string; targetPath: string; sourceId: string },
) {
  const admins = await sql<{ user_id: string }>`
    select user_id from bridge_profiles where internal_role = 'super_admin'`;
  for (const admin of admins) {
    await sql`
      insert into bridge_notifications
        (event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
      values (${`${opts.eventKey}:${admin.user_id}`}, ${admin.user_id}, 'ORGANIZATION',
        ${opts.title}, ${opts.message}, ${opts.targetPath}, 'bridge_organization_profile', ${opts.sourceId})
      on conflict (event_key) do nothing`;
  }
}

async function notifyUser(
  sql: Sql,
  opts: { userId: string; eventKey: string; title: string; message: string },
) {
  await sql`
    insert into bridge_notifications
      (event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
    values (${opts.eventKey}, ${opts.userId}, 'ORGANIZATION', ${opts.title}, ${opts.message},
      '/account', 'bridge_organization_profile', ${opts.userId})
    on conflict (event_key) do nothing`;
}

/**
 * Documentary verification completes only when the profile was submitted,
 * legal/billing/payout details are complete, and the latest copy of every
 * required document is VERIFIED. This also activates an invited authorised
 * owner association. Drafts never complete here.
 */
async function completeOrganizationVerificationIfReady(
  tx: Sql,
  userId: string,
): Promise<boolean> {
  const row = await loadRow(tx, userId);
  if (!row || row.verification_status !== "pending") return false;
  const record = toRecord(row);
  const completeness = organizationCompleteness(record);
  if (!completeness.agreementReady || !completeness.invoiceReady || !completeness.payoutReady)
    return false;
  const latest = await tx<{ document_type: string; status: string }>`
    select distinct on (document_type) document_type, status
    from bridge_organization_documents
    where user_id = ${userId} and status <> 'PENDING_UPLOAD'
    order by document_type, created_at desc`;
  const byType = new Map(latest.map((d) => [d.document_type, d.status]));
  const required = requiredOrganizationDocuments(record);
  if (!required.every((type) => byType.get(type) === "VERIFIED")) return false;
  await tx`
    update bridge_organization_profiles
    set verification_status = 'verified', verified_at = now(), updated_at = now()
    where user_id = ${userId} and verification_status = 'pending'`;
  if (row.organization_id) {
    await tx`
      update bridge_organization_memberships
      set status = 'active', updated_at = now()
      where organization_id = ${row.organization_id}::uuid
        and user_id = ${userId} and membership_role = 'owner' and status = 'invited'`;
    await tx`
      update bridge_profiles
      set organization_id = coalesce(organization_id, ${row.organization_id}::uuid),
          updated_at = now()
      where user_id = ${userId}`;
  }
  return true;
}

export const getOwnOrganizationProfile = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!["independent_creator", "studio"].includes(actor.accountType) && actor.internalRole !== "super_admin")
      throw new Error("Organisation profile is available to creator, studio and cinema-owner accounts");
    const sql = await getSql();
    try {
      const association = await loadOrganizationAssociation(sql, actor.userId);
      const row = await loadRow(sql, actor.userId);
      const record = toRecord(row);
      const documents = await sql<DocumentRow>`
        select id, user_id, document_type, file_name, content_type, byte_size, status,
               review_note, reviewed_at, created_at
        from bridge_organization_documents
        where user_id = ${actor.userId} and status <> 'PENDING_UPLOAD'
        order by created_at desc limit 50`;
      const pendingAssociationRows = await sql`
        select o.id::text as organization_id, o.legal_name
        from bridge_notifications n
        join bridge_organizations o
          on o.id::text = split_part(n.event_key, ':', 2) and o.status = 'active'
        where n.recipient_user_id = ${actor.userId}
          and n.event_key like 'organization-association-pending:%'
        order by n.created_at desc limit 1`;
      const pendingAssociation = pendingAssociationRows[0]
        ? { organizationId: pendingAssociationRows[0].organization_id as string, legalName: pendingAssociationRows[0].legal_name as string }
        : null;
      const mappedDocuments = documents.map(toDocument);
      return {
        enabled: true as const,
        association,
        associationRequest: pendingAssociation,
        workflow: organizationWorkflowSteps({
          profile: record,
          association,
          documents: mappedDocuments,
        }),
        profile: record,
        completeness: organizationCompleteness(record),
        agreementParty: agreementPartyBlock(record),
        // Owner-only billing header (includes GSTIN for tax documents).
        billingHeader: billingHeader(record ? { ...record, gstin: row?.gstin ?? null } : null),
        documents: mappedDocuments,
      };
    } catch (error) {
      if (isMissingTable(error)) {
        return {
          enabled: false as const,
          message: MIGRATION_HINT,
          association: null,
          associationRequest: null,
          workflow: organizationWorkflowSteps({ profile: null, association: null, documents: [] }),
          profile: null,
          completeness: organizationCompleteness(null),
          agreementParty: null,
          billingHeader: null,
          documents: [],
        };
      }
      throw error;
    }
  });

const organizationSearchInput = z.object({ query: z.string().trim().min(2).max(80) });

export const searchExistingOrganizations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(organizationSearchInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!["independent_creator", "studio"].includes(actor.accountType))
      throw new Error("Creator or Studio account required");
    const sql = await getSql();
    const term = data.query.trim().replace(/[\\%_]/g, " ");
    const rows = await sql<{ id: string; legal_name: string; duplicate_count: number | string }>`
      select id::text as id, legal_name,
        count(*) over (partition by lower(trim(legal_name))) as duplicate_count
      from bridge_organizations
      where status = 'active'
        and (legal_name ilike ${"%" + term + "%"} or normalized_name ilike ${"%" + term + "%"})
      order by legal_name asc
      limit 10`;
    return { organizations: rows.map((row: { id: string; legal_name: string; duplicate_count: number | string }) => ({ id: row.id, legalName: row.legal_name, duplicateName: Number(row.duplicate_count) > 1 })) };
  });

export const requestOrganizationAssociation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ organizationId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!["independent_creator", "studio"].includes(actor.accountType) || !actor.emailVerified)
      throw new Error("A verified Creator or Studio account is required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      await tx`select user_id from bridge_profiles where user_id = ${actor.userId} for update`;
      const orgs = await tx<{ id: string; legal_name: string }>`
        select id::text as id, legal_name from bridge_organizations
        where id = ${data.organizationId}::uuid and status = 'active' for update`;
      const organization = orgs[0] as { id: string; legal_name: string } | undefined;
      if (!organization) throw new Error("That organisation is unavailable");
      const duplicateRows = await tx<{ count: number }>`
        select count(*)::int as count from bridge_organizations
        where status = 'active'
          and lower(trim(legal_name)) = (
            select lower(trim(legal_name)) from bridge_organizations where id = ${organization.id}::uuid
          )`;
      if (Number(duplicateRows[0]?.count ?? 0) > 1)
        throw new Error("Multiple active organisations use this name. Contact Bridge support; no association was made.");
      const memberships = await tx<{ organization_id: string; status: string; membership_role: string }>`
        select organization_id::text as organization_id, status, membership_role
        from bridge_organization_memberships
        where user_id = ${actor.userId}
        for update`;
      if (memberships.some((membership: { organization_id: string; status: string }) => membership.organization_id !== organization.id))
        throw new Error("This account already has an organisation association or pending invitation");
      if (memberships.some((membership: { organization_id: string; status: string }) => membership.organization_id === organization.id && ["suspended", "removed"].includes(membership.status)))
        throw new Error("This organisation membership is suspended or removed. Contact its owner.");
      if (memberships.some((membership: { organization_id: string; membership_role: string }) => membership.organization_id === organization.id && membership.membership_role === "owner"))
        return { status: "already_requested" as const, legalName: organization.legal_name };
      const profileRows = await tx<{ organization_id: string | null }>`
        select organization_id::text as organization_id
        from bridge_organization_profiles where user_id = ${actor.userId} for update`;
      const profileOrg = (profileRows[0] as { organization_id: string | null } | undefined)?.organization_id ?? null;
      if (profileOrg && profileOrg !== organization.id)
        throw new Error("Your account profile is already linked to another organisation");
      const owners = await tx<{ user_id: string }>`
        select user_id from bridge_organization_memberships
        where organization_id = ${organization.id}::uuid
          and membership_role = 'owner' and status = 'active'`;
      if (!owners.length) throw new Error("This organisation has no active owner available to authorise the request");
      const eventKey = `organization-association-request:${organization.id}:${actor.userId}`;
      for (const owner of owners as Array<{ user_id: string }>) {
        await tx`
          insert into bridge_notifications
            (event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
          values (${eventKey + ":" + owner.user_id}, ${owner.user_id}, 'ORGANIZATION',
            'Organisation association request',
            ${actor.displayName + " (" + actor.email + ") requested owner association with " + organization.legal_name + ". Review and approve only if authorised."},
            '/account', 'organization_association_request', ${actor.userId})
          on conflict (event_key) do nothing`;
      }
      await tx`
        insert into bridge_notifications
          (event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
        values (${"organization-association-pending:" + organization.id + ":" + actor.userId},
          ${actor.userId}, 'ORGANIZATION', 'Organisation association request sent',
          ${"Your request to associate with " + organization.legal_name + " is waiting for an active organisation owner to authorise it."},
          '/account', 'organization_association_request', ${actor.userId})
        on conflict (event_key) do nothing`;
      await writeAudit({
        actorUserId: actor.userId,
        action: "organization.association_requested",
        entityType: "bridge_organization",
        entityId: organization.id,
        metadata: { legalName: organization.legal_name, approvalRequired: "active_organisation_owner" },
      }, tx);
      return { status: "requested" as const, legalName: organization.legal_name };
    });
  });

export const listOrganizationAssociationRequests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      organization_id: string; legal_name: string; requester_user_id: string;
      requester_name: string; requester_email: string; created_at: string | Date;
    }>`
      select split_part(n.event_key, ':', 2) as organization_id,
        o.legal_name, n.source_id as requester_user_id,
        bp.display_name as requester_name, bp.email as requester_email, n.created_at
      from bridge_notifications n
      join bridge_organizations o on o.id::text = split_part(n.event_key, ':', 2)
      join bridge_profiles bp on bp.user_id = n.source_id
      where n.recipient_user_id = ${actor.userId}
        and n.event_key like 'organization-association-request:%'
        and o.status = 'active'
        and exists (
          select 1 from bridge_organization_memberships own
          where own.organization_id = o.id and own.user_id = ${actor.userId}
            and own.membership_role = 'owner' and own.status = 'active'
        )
        and not exists (
          select 1 from bridge_organization_memberships requested
          where requested.organization_id = o.id and requested.user_id = n.source_id
            and requested.membership_role = 'owner'
            and requested.status in ('active','invited')
        )
      order by n.created_at desc limit 50`;
    return {
      requests: rows.map((row: { organization_id: string; legal_name: string; requester_user_id: string; requester_name: string; requester_email: string; created_at: string | Date }) => ({
        organizationId: row.organization_id,
        legalName: row.legal_name,
        requesterUserId: row.requester_user_id,
        requesterName: row.requester_name,
        requesterEmail: row.requester_email,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      })),
    };
  });

export const approveOrganizationAssociationRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ organizationId: z.string().uuid(), requesterUserId: z.string().min(1).max(200) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.emailVerified) throw new Error("Verified organisation-owner account required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const orgs = await tx<{ id: string; legal_name: string }>`
        select id::text as id, legal_name from bridge_organizations
        where id = ${data.organizationId}::uuid and status = 'active' for update`;
      const organization = orgs[0] as { id: string; legal_name: string } | undefined;
      if (!organization) throw new Error("Organisation is unavailable");
      const owner = await tx<{ user_id: string }>`
        select user_id from bridge_organization_memberships
        where organization_id = ${organization.id}::uuid and user_id = ${actor.userId}
          and membership_role = 'owner' and status = 'active' for update`;
      if (!owner[0]) throw new Error("Only an active owner of this organisation can approve association");
      const request = await tx<{ event_key: string }>`
        select event_key from bridge_notifications
        where recipient_user_id = ${actor.userId}
          and source_id = ${data.requesterUserId}
          and event_key = ${"organization-association-request:" + organization.id + ":" + data.requesterUserId + ":" + actor.userId}
        limit 1 for update`;
      if (!request[0]) throw new Error("Association request not found or no longer available");
      const requester = await tx<{ account_type: string; organization_id: string | null }>`
        select account_type, organization_id::text as organization_id
        from bridge_profiles where user_id = ${data.requesterUserId} for update`;
      if (!requester[0] || !["independent_creator", "studio"].includes(requester[0].account_type))
        throw new Error("Requester account is no longer eligible");
      await tx`select user_id from bridge_profiles where user_id = ${data.requesterUserId} for update`;
      const memberships = await tx<{ organization_id: string; status: string; membership_role: string }>`
        select organization_id::text as organization_id, status, membership_role
        from bridge_organization_memberships
        where user_id = ${data.requesterUserId}
        for update`;
      if (memberships.some((m: { organization_id: string; status: string }) => m.organization_id !== organization.id))
        throw new Error("Requester already has another organisation association or invitation");
      if (memberships.some((m: { organization_id: string; status: string }) => m.organization_id === organization.id && ["suspended", "removed"].includes(m.status)))
        throw new Error("Requester has a suspended or removed membership in this organisation");
      if (requester[0].organization_id && requester[0].organization_id !== organization.id)
        throw new Error("Requester account is already linked to another organisation");
      await tx`
        insert into bridge_organization_memberships
          (organization_id, user_id, membership_role, status, created_by)
        values (${organization.id}::uuid, ${data.requesterUserId}, 'owner', 'invited', ${actor.userId})
        on conflict (organization_id, user_id) do update
          set membership_role = 'owner',
              status = case when bridge_organization_memberships.status = 'active' then 'active' else 'invited' end,
              updated_at = now()`;
      await tx`
        update bridge_organization_profiles
        set organization_id = coalesce(organization_id, ${organization.id}::uuid), updated_at = now()
        where user_id = ${data.requesterUserId}
          and (organization_id is null or organization_id = ${organization.id}::uuid)`;
      await tx`
        delete from bridge_notifications
        where recipient_user_id = ${data.requesterUserId}
          and event_key = ${"organization-association-pending:" + organization.id + ":" + data.requesterUserId}`;
      await notifyUser(tx, {
        userId: data.requesterUserId,
        eventKey: `organization-association-approved:${organization.id}:${data.requesterUserId}`,
        title: "Organisation owner association authorised",
        message: `The active owner of ${organization.legal_name} authorised your account association. Documentary organisation verification is still separate and pending.`,
      });
      await writeAudit({
        actorUserId: actor.userId,
        action: "organization.association_authorised_by_owner",
        entityType: "bridge_organization",
        entityId: organization.id,
        metadata: { requesterUserId: data.requesterUserId, membershipStatus: "invited", documentaryVerification: "not_approved" },
      }, tx);
      return { status: "authorised" as const, legalName: organization.legal_name };
    });
  });

export const rejectOrganizationAssociationRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ organizationId: z.string().uuid(), requesterUserId: z.string().min(1).max(200) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.emailVerified) throw new Error("Verified organisation-owner account required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const owner = await tx<{ id: string; legal_name: string }>`
        select o.id::text as id, o.legal_name
        from bridge_organizations o
        join bridge_organization_memberships m on m.organization_id = o.id
        where o.id = ${data.organizationId}::uuid and o.status = 'active'
          and m.user_id = ${actor.userId} and m.membership_role = 'owner' and m.status = 'active'
        for update`;
      if (!owner[0]) throw new Error("Only an active owner of this organisation can decline association");
      const eventKey = "organization-association-request:" + data.organizationId + ":" + data.requesterUserId + ":" + actor.userId;
      const request = await tx<{ event_key: string }>`
        select event_key from bridge_notifications
        where recipient_user_id = ${actor.userId} and source_id = ${data.requesterUserId}
          and event_key = ${eventKey} limit 1 for update`;
      if (!request[0]) throw new Error("Association request not found or no longer available");
      await tx`
        delete from bridge_notifications
        where recipient_user_id = ${actor.userId} and event_key = ${eventKey}`;
      await tx`
        delete from bridge_notifications
        where recipient_user_id = ${data.requesterUserId}
          and event_key = ${"organization-association-pending:" + data.organizationId + ":" + data.requesterUserId}`;
      await notifyUser(tx, {
        userId: data.requesterUserId,
        eventKey: `organization-association-declined:${data.organizationId}:${data.requesterUserId}`,
        title: "Organisation association not authorised",
        message: `The owner of ${owner[0].legal_name} did not authorise this association request. No organisation membership was created.`,
      });
      await writeAudit({
        actorUserId: actor.userId,
        action: "organization.association_declined_by_owner",
        entityType: "bridge_organization",
        entityId: data.organizationId,
        metadata: { requesterUserId: data.requesterUserId, membershipCreated: false },
      }, tx);
      return { status: "declined" as const };
    });
  });

const saveInput = z.object({
  bannerName: z.string().max(200),
  entityType: z.enum(ENTITY_TYPES),
  legalName: z.string().max(200),
  signatoryName: z.string().max(200),
  signatoryRole: z.string().max(120),
  registeredAddress: z.string().max(1000),
  state: z.string().max(100),
  pinCode: z.string().max(10),
  phone: z.string().max(30),
  billingEmail: z.string().max(200),
  gstRegistered: z.boolean(),
  gstin: z.string().max(30),
  pan: z.string().max(20),
  registrationNumber: z.string().max(60),
  payoutAccountHolder: z.string().max(200),
  payoutAccountNumber: z.string().max(40),
  payoutAccountNumberConfirm: z.string().max(40),
  payoutIfsc: z.string().max(20),
  payoutBankName: z.string().max(200),
  payoutBranch: z.string().max(200),
  payoutUpi: z.string().max(100),
  payoutChangeConfirmed: z.boolean(),
  /** draft = prepare only, not a submission; submit = documentary review. */
  submissionIntent: z.enum(["draft", "submit"]).optional(),
  /** Super Admin may save on behalf of an account; defaults to own. */
  targetUserId: z.string().min(1).max(200).optional(),
});

export const saveOrganizationProfile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(saveInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const targetUserId = data.targetUserId ?? actor.userId;
    if (!canEditOrganizationProfile(actor, targetUserId)) throw new Error("Forbidden");
    const sql = await getSql();

    let existing: ProfileRow | undefined;
    try {
      existing = await loadRow(sql, targetUserId);
    } catch (error) {
      if (isMissingTable(error)) throw new Error(MIGRATION_HINT);
      throw error;
    }
    const payoutAlreadyOnFile = Boolean(existing?.payout_account_number);
    const draft = data.submissionIntent === "draft";
    const errors = validateOrganizationProfile(data, {
      payoutAlreadyOnFile,
      gstinAlreadyOnFile: Boolean(existing?.gstin),
      draft,
    });
    if (errors.length) throw new Error(errors.join(". "));

    // Blank sensitive fields mean "keep what is on file" — the UI only ever
    // sees masked values, so it cannot resubmit the full PAN/GSTIN/bank.
    const gstin = data.gstin.trim()
      ? normalizeGstin(data.gstin)
      : data.gstRegistered
        ? existing?.gstin ?? null
        : null;
    if (data.gstRegistered && (!gstin || !isValidGstin(gstin)))
      throw new Error("GSTIN is required when GST registered");
    const pan = data.pan.trim() ? normalizePan(data.pan) : existing?.pan ?? null;
    if (pan && !isValidPan(pan)) throw new Error("PAN format is invalid (e.g. ABCDE1234F)");
    if (gstin && pan && gstin.slice(2, 12) !== pan)
      throw new Error("GSTIN does not contain the PAN on file — check both numbers");

    const accountNumber = normalizeAccountNumber(data.payoutAccountNumber);
    const upiChanged = Boolean(
      data.payoutUpi.trim() && data.payoutUpi.trim() !== (existing?.payout_upi ?? ""),
    );
    const routingChanged = Boolean(
      (payoutAlreadyOnFile &&
        ((accountNumber && accountNumber !== (existing?.payout_account_number ?? "")) ||
          (data.payoutIfsc.trim() &&
            normalizeIfsc(data.payoutIfsc) !== (existing?.payout_ifsc ?? "")) ||
          (data.payoutAccountHolder.trim() &&
            data.payoutAccountHolder.trim() !== (existing?.payout_account_holder ?? "")))) ||
        (existing?.payout_upi && upiChanged),
    );
    const payoutChanged =
      routingChanged || Boolean(accountNumber && !payoutAlreadyOnFile) || upiChanged;
    if (routingChanged && !data.payoutChangeConfirmed)
      throw new Error("Confirm the payout bank change to continue");

    const clean = (v: string) => v.trim() || null;
    const ownAssociation =
      targetUserId === actor.userId ? await loadOrganizationAssociation(sql, actor.userId) : null;
    // Drafts never submit or restart review. Preserve an existing pending
    // review; a verified record is preserved only when identity is unchanged
    // by the guarded UPDATE below. Identity edits invalidate verification.
    const submittedStatus = draft
      ? existing?.verification_status === "pending" ? "pending" : "not_submitted"
      : "pending";
    const identityChanged = Boolean(
      existing &&
        (clean(data.legalName) !== existing.legal_name ||
          data.entityType !== existing.entity_type ||
          clean(data.registrationNumber) !== existing.registration_number ||
          clean(data.signatoryName) !== existing.signatory_name ||
          gstin !== existing.gstin ||
          pan !== existing.pan),
    );
    await sql.transaction(async (tx) => {
      await tx`
        insert into bridge_organization_profiles (
          user_id, organization_id, banner_name, entity_type, legal_name, signatory_name, signatory_role,
          registered_address, state, pin_code, phone, billing_email, gst_registered,
          gstin, pan, registration_number, payout_account_holder, payout_account_number,
          payout_ifsc, payout_bank_name, payout_branch, payout_upi,
          payout_updated_at, payout_updated_by, verification_status, updated_at
        ) values (
          ${targetUserId}, ${targetUserId === actor.userId ? existing?.organization_id ?? ownAssociation?.organizationId ?? null : existing?.organization_id ?? null}, ${clean(data.bannerName)}, ${data.entityType}, ${clean(data.legalName)},
          ${clean(data.signatoryName)}, ${clean(data.signatoryRole)}, ${clean(data.registeredAddress)},
          ${clean(data.state)}, ${clean(data.pinCode)}, ${clean(data.phone)},
          ${data.billingEmail.trim().toLowerCase() || null}, ${data.gstRegistered},
          ${gstin}, ${pan}, ${clean(data.registrationNumber)},
          ${clean(data.payoutAccountHolder) ?? existing?.payout_account_holder ?? null},
          ${accountNumber || existing?.payout_account_number || null},
          ${data.payoutIfsc.trim() ? normalizeIfsc(data.payoutIfsc) : existing?.payout_ifsc ?? null},
          ${clean(data.payoutBankName) ?? existing?.payout_bank_name ?? null},
          ${clean(data.payoutBranch) ?? existing?.payout_branch ?? null},
          ${clean(data.payoutUpi) ?? existing?.payout_upi ?? null},
          ${payoutChanged ? new Date().toISOString() : null},
          ${payoutChanged ? actor.userId : null},
          ${submittedStatus}, now()
        )
        on conflict (user_id) do update set
          organization_id = coalesce(excluded.organization_id, bridge_organization_profiles.organization_id),
          banner_name = excluded.banner_name,
          entity_type = excluded.entity_type,
          legal_name = excluded.legal_name,
          signatory_name = excluded.signatory_name,
          signatory_role = excluded.signatory_role,
          registered_address = excluded.registered_address,
          state = excluded.state,
          pin_code = excluded.pin_code,
          phone = excluded.phone,
          billing_email = excluded.billing_email,
          gst_registered = excluded.gst_registered,
          gstin = excluded.gstin,
          pan = excluded.pan,
          registration_number = excluded.registration_number,
          payout_account_holder = excluded.payout_account_holder,
          payout_account_number = excluded.payout_account_number,
          payout_ifsc = excluded.payout_ifsc,
          payout_bank_name = excluded.payout_bank_name,
          payout_branch = excluded.payout_branch,
          payout_upi = excluded.payout_upi,
          payout_updated_at = coalesce(excluded.payout_updated_at, bridge_organization_profiles.payout_updated_at),
          payout_updated_by = coalesce(excluded.payout_updated_by, bridge_organization_profiles.payout_updated_by),
          verification_status = case
            when bridge_organization_profiles.verification_status = 'verified'
              and bridge_organization_profiles.legal_name is not distinct from excluded.legal_name
              and bridge_organization_profiles.gstin is not distinct from excluded.gstin
              and bridge_organization_profiles.pan is not distinct from excluded.pan
            then 'verified' else ${submittedStatus} end,
          updated_at = now()`;

      // Keep the display organisation name in sync for existing surfaces.
      await tx`
        update bridge_profiles set organization_name = ${clean(data.bannerName)}
        where user_id = ${targetUserId}`;

      if (identityChanged) {
        // Documents approved for the previous identity cannot verify a
        // changed legal name / PAN / GSTIN / registration / signatory.
        await tx`
          update bridge_organization_documents
          set status = 'PENDING_REVIEW', reviewed_by = null, reviewed_at = null,
              review_note = 'Identity details changed; document needs re-review.',
              updated_at = now()
          where user_id = ${targetUserId} and status = 'VERIFIED'`;
      }
      if (!draft) await completeOrganizationVerificationIfReady(tx, targetUserId);

      await writeAudit(
        {
          actorUserId: actor.userId,
          action: payoutChanged ? "organization.payout_changed" : "organization.profile_saved",
          entityType: "bridge_organization_profile",
          entityId: targetUserId,
          metadata: {
            entityType: data.entityType,
            gstRegistered: data.gstRegistered,
            gstinMasked: maskGstin(gstin),
            panMasked: maskPan(pan),
            payoutAccountMasked: maskTail(accountNumber || existing?.payout_account_number),
            payoutChanged,
            savedBySuperAdmin: targetUserId !== actor.userId,
            submissionIntent: draft ? "draft" : "submit",
            identityChanged,
          },
        },
        tx,
      );

      if (routingChanged) {
        await notifySuperAdmins(tx, {
          eventKey: `org-payout-changed:${targetUserId}:${Date.now()}`,
          title: "Payout bank details changed",
          message: "An account changed its revenue payout bank account. Review before the next payout.",
          targetPath: "/admin",
          sourceId: targetUserId,
        });
        if (targetUserId !== actor.userId) {
          await notifyUser(tx, {
            userId: targetUserId,
            eventKey: `org-payout-changed-owner:${targetUserId}:${Date.now()}`,
            title: "Payout bank details updated",
            message: "Your revenue payout bank details were updated by Bridge admin. Contact Bridge if this was not expected.",
          });
        }
      }
    });

    const record = toRecord(await loadRow(sql, targetUserId));
    return { profile: record, completeness: organizationCompleteness(record), payoutChanged };
  });

const DOCUMENT_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;

export const requestOrganizationDocumentUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      documentType: z.enum(ORGANIZATION_DOCUMENT_TYPES),
      filename: z.string().min(1).max(160),
      contentType: z.enum(DOCUMENT_CONTENT_TYPES),
      byteSize: z.number().int().positive().max(10 * 1024 * 1024),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!["independent_creator", "studio"].includes(actor.accountType) && actor.internalRole !== "super_admin")
      throw new Error("Forbidden");
    const sql = await getSql();
    const id = randomBytes(16).toString("hex");
    const safeName = data.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
    const key = `organization-kyc/${actor.userId}/${data.documentType.toLowerCase()}/${id}-${safeName}`;
    try {
      await sql`
        insert into bridge_organization_documents
          (id, user_id, document_type, file_name, content_type, byte_size, storage_key, status)
        values (${id}, ${actor.userId}, ${data.documentType}, ${data.filename},
          ${data.contentType}, ${data.byteSize}, ${key}, 'PENDING_UPLOAD')`;
    } catch (error) {
      if (isMissingTable(error)) throw new Error(MIGRATION_HINT);
      throw error;
    }
    const { signUpload } = await import("./oci-object-storage.server");
    const signed = await signUpload({ key, contentType: data.contentType, expiresIn: 900 });
    await writeAudit({
      actorUserId: actor.userId,
      action: "organization.document_upload_signed",
      entityType: "bridge_organization_document",
      entityId: id,
      metadata: { documentType: data.documentType },
    });
    return { documentId: id, ...signed };
  });

export const confirmOrganizationDocumentUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.string().min(8).max(80) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql<DocumentRow & { storage_key: string }>`
      select * from bridge_organization_documents
      where id = ${data.documentId} and user_id = ${actor.userId} limit 1`;
    const doc = rows[0];
    if (!doc) throw new Error("Document not found");
    if (doc.status !== "PENDING_UPLOAD") return { document: toDocument(doc) };
    const { verifyObject, sealVerifiedObject, deleteObject } =
      await import("./oci-object-storage.server");
    const verified = await verifyObject(doc.storage_key, doc.content_type);
    if (!verified.byteSize || verified.byteSize > 10 * 1024 * 1024)
      throw new Error("Uploaded document size is invalid");
    if (!verified.etag) throw new Error("Uploaded document could not be sealed");
    // The signed upload URL stays writable until it expires, so copy the
    // confirmed bytes to a sealed key the owner cannot write to and review
    // only that copy; then remove the writable upload object.
    const sealedKey = doc.storage_key.replace(
      /^organization-kyc\//,
      "organization-kyc-sealed/",
    );
    const sealed = await sealVerifiedObject(doc.storage_key, sealedKey, verified.etag);
    if (!sealed.byteSize || sealed.byteSize > 10 * 1024 * 1024)
      throw new Error("Uploaded document size is invalid");
    const updated = await sql<DocumentRow>`
      update bridge_organization_documents
      set status = 'PENDING_REVIEW', byte_size = ${sealed.byteSize},
          storage_key = ${sealedKey}, updated_at = now()
      where id = ${doc.id} and status = 'PENDING_UPLOAD'
      returning *`;
    if (updated[0]) await deleteObject(doc.storage_key).catch(() => undefined);
    // Uploading a document prepares evidence; it does not submit a draft.
    await sql`
      update bridge_organization_profiles set verification_status = 'pending', updated_at = now()
      where user_id = ${actor.userId}
        and verification_status in ('pending', 'rejected')`;
    await notifySuperAdmins(sql, {
      eventKey: `org-document-review:${doc.id}`,
      title: "Organisation document to verify",
      message: `A ${doc.document_type.replaceAll("_", " ").toLowerCase()} document was uploaded for verification.`,
      targetPath: "/admin",
      sourceId: actor.userId,
    });
    await writeAudit({
      actorUserId: actor.userId,
      action: "organization.document_uploaded",
      entityType: "bridge_organization_document",
      entityId: doc.id,
      metadata: { documentType: doc.document_type, byteSize: verified.byteSize },
    });
    return { document: toDocument(updated[0] ?? doc) };
  });

export const requestOrganizationDocumentDownload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.string().min(8).max(80) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql<DocumentRow & { storage_key: string }>`
      select * from bridge_organization_documents where id = ${data.documentId} limit 1`;
    const doc = rows[0];
    if (!doc || (actor.userId !== doc.user_id && actor.internalRole !== "super_admin"))
      throw new Error("Not found");
    if (doc.status === "PENDING_UPLOAD") throw new Error("Document upload is not complete");
    const { signDownload } = await import("./oci-object-storage.server");
    const signed = await signDownload({ key: doc.storage_key, expiresIn: 300 });
    await writeAudit({
      actorUserId: actor.userId,
      action: "organization.document_download_signed",
      entityType: "bridge_organization_document",
      entityId: doc.id,
      metadata: { documentType: doc.document_type, ownerUserId: doc.user_id },
    });
    return signed;
  });

export const listOrganizationVerificationQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin")
      throw new Error("Super Admin access required");
    const sql = await getSql();
    try {
      const profiles = await sql<ProfileRow & { email: string; display_name: string; account_type: string }>`
        select op.*, bp.email, bp.display_name, bp.account_type
        from bridge_organization_profiles op
        join bridge_profiles bp on bp.user_id = op.user_id
        where op.verification_status in ('pending', 'rejected')
        order by op.updated_at asc limit 100`;
      const documents = await sql<DocumentRow>`
        select * from bridge_organization_documents
        where status = 'PENDING_REVIEW' order by created_at asc limit 200`;
      const docsByUser = new Map<string, ReturnType<typeof toDocument>[]>();
      for (const doc of documents) {
        const list = docsByUser.get(doc.user_id) ?? [];
        list.push(toDocument(doc));
        docsByUser.set(doc.user_id, list);
      }
      return {
        enabled: true as const,
        queue: profiles.map((row) => ({
          userId: row.user_id,
          email: row.email,
          displayName: row.display_name,
          accountType: row.account_type,
          profile: toRecord(row),
          completeness: organizationCompleteness(toRecord(row)),
          documents: docsByUser.get(row.user_id) ?? [],
        })),
        orphanDocuments: documents
          .filter((doc) => !profiles.some((p) => p.user_id === doc.user_id))
          .map((doc) => ({ userId: doc.user_id, document: toDocument(doc) })),
      };
    } catch (error) {
      if (isMissingTable(error)) return { enabled: false as const, message: MIGRATION_HINT, queue: [], orphanDocuments: [] };
      throw error;
    }
  });

export const reviewOrganizationDocument = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      documentId: z.string().min(8).max(80),
      decision: z.enum(["VERIFIED", "REJECTED"]),
      note: z.string().trim().min(3).max(1000),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin")
      throw new Error("Super Admin access required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<DocumentRow>`
        select * from bridge_organization_documents where id = ${data.documentId} for update`;
      const doc = rows[0];
      if (!doc || doc.status !== "PENDING_REVIEW") throw new Error("Document is not awaiting review");
      await tx`
        update bridge_organization_documents
        set status = ${data.decision}, review_note = ${data.note},
            reviewed_by = ${actor.userId}, reviewed_at = now(), updated_at = now()
        where id = ${doc.id}`;
      // Profile is verified once no document is rejected/pending and at
      // least one KYC document is verified; rejection keeps it pending
      // action by the owner.
      // Only the latest document per type counts: a rejected upload that was
      // replaced by a verified correction must not block verification forever.
      const latest = await tx<{ status: string }>`
        select distinct on (document_type) status
        from bridge_organization_documents
        where user_id = ${doc.user_id} and status <> 'PENDING_UPLOAD'
        order by document_type, created_at desc`;
      const c = {
        pending: latest.filter((d) => d.status === "PENDING_REVIEW").length,
        rejected: latest.filter((d) => d.status === "REJECTED").length,
        verified: latest.filter((d) => d.status === "VERIFIED").length,
      };
      // Derive solely from the latest document per type: rejecting an older
      // pending upload whose replacement is already verified must not mark
      // the profile rejected.
      const profileRows = await tx<{ verification_status: string }>`
        select verification_status from bridge_organization_profiles
        where user_id = ${doc.user_id} for update`;
      const currentStatus = profileRows[0]?.verification_status ?? "not_submitted";
      let profileStatus =
        currentStatus === "not_submitted" ? "not_submitted"
        : c.rejected > 0 ? "rejected"
        : "pending";
      await tx`
        update bridge_organization_profiles
        set verification_status = ${profileStatus},
            verified_by = null,
            verified_at = null,
            updated_at = now()
        where user_id = ${doc.user_id}`;
      if (profileStatus === "pending" && await completeOrganizationVerificationIfReady(tx, doc.user_id)) {
        profileStatus = "verified";
        await tx`
          update bridge_organization_profiles
          set verified_by = ${actor.userId}, updated_at = now()
          where user_id = ${doc.user_id}`;
      }
      await notifyUser(tx, {
        userId: doc.user_id,
        eventKey: `org-document-reviewed:${doc.id}:${data.decision}`,
        title: data.decision === "VERIFIED" ? "Organisation document verified" : "Organisation document needs attention",
        message: data.decision === "VERIFIED"
          ? "Your organisation document was verified by Bridge."
          : `Your organisation document was not accepted: ${data.note}`,
      });
      await writeAudit(
        {
          actorUserId: actor.userId,
          action: `organization.document_${data.decision.toLowerCase()}`,
          entityType: "bridge_organization_document",
          entityId: doc.id,
          metadata: { documentType: doc.document_type, ownerUserId: doc.user_id, note: data.note, profileStatus },
        },
        tx,
      );
      return { status: data.decision, profileStatus };
    });
  });

/**
 * Agreement party + billing header for a title owner, for licence proposal,
 * invoice and revenue-statement generators. Internal/finance or the owner
 * only; returns nulls (never throws) when the profile/migration is absent
 * so existing flows keep working until the profile is filled.
 */
export async function loadOrganizationPartyForOwner(
  sql: Sql,
  actor: { userId: string; accountType: string; internalRole: string | null },
  ownerUserId: string,
) {
  if (!canViewOrganizationProfile(actor, ownerUserId)) throw new Error("Forbidden");
  try {
    const row = await loadRow(sql, ownerUserId);
    const record = toRecord(row);
    return {
      agreementParty: agreementPartyBlock(record),
      billingHeader: billingHeader(record ? { ...record, gstin: row?.gstin ?? null } : null),
      completeness: organizationCompleteness(record),
    };
  } catch (error) {
    if (isMissingTable(error))
      return { agreementParty: null, billingHeader: null, completeness: organizationCompleteness(null) };
    throw error;
  }
}
