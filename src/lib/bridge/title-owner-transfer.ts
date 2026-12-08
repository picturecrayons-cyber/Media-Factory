import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { writeAudit } from "./audit";
import { requireVerifiedActor } from "./session";
import {
  canRequestTitleOwnerTransfer,
  canReviewTitleOwnerTransfer,
  canExecuteTitleOwnerTransfer,
} from "./title-owner-transfer-policy";

const transferRequestInput = z.object({
  titleId: z.string().min(8).max(64),
  evidenceDocumentIds: z.array(z.string().uuid()).min(1).max(20),
  idempotencyKey: z.string().trim().min(12).max(120),
});
const reviewInput = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["APPROVE", "REJECT"]),
  reason: z.string().trim().min(8).max(2000),
});
const executeInput = z.object({ requestId: z.string().uuid() });

const ALLOWED_TITLES = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);
const RECIPIENT_EMAIL = "streamvistaltd@gmail.com";
const SOURCE_EMAIL_BY_TITLE: Record<string, string> = {
  "cb8c141dc72d727a53a4f35d8851e100": "abijithasokan@crayonspictures.com",
  "f15e0a5385aaf8365f6ad730de747da0": "abijithasokan@crayonspictures.com",
  "858f0ec5a11bc9acd2e9c20266541a3a": "picturecrayons@gmail.com",
};

type TransferRow = {
  id: string;
  title_id: string;
  source_owner_user_id: string;
  source_owner_account_type: string;
  source_owner_organization_id: string | null;
  destination_user_id: string;
  requested_by: string;
  evidence_document_ids: string[];
  source_title_updated_at: string | Date;
  status: string;
  legal_reviewer_user_id: string | null;
};

async function activeHold(tx: Sql, titleId: string) {
  const rows = await tx<{ hold_code: string; reason: string }>`
    select hold_code,reason from bridge_title_owner_transfer_holds
    where title_id=${titleId} and released_at is null limit 1
  `;
  return rows[0] ?? null;
}

async function unresolvedClaim(tx: Sql, titleId: string) {
  const rows = await tx<{ id: string }>`
    select id from bridge_independent_title_claims
    where title_id=${titleId} and status in ('PENDING','UNDER_REVIEW','NEEDS_INFORMATION')
    limit 1
  `;
  return Boolean(rows[0]);
}

async function loadVerifiedEvidence(tx: Sql, titleId: string, ids: string[]) {
  const rows = await tx<{
    id: string;
    submitted_by: string;
    confirmed_by: string | null;
    document_type: string;
  }>`
    select id,submitted_by,confirmed_by,document_type
    from bridge_legal_evidence_documents
    where title_id=${titleId}
      and id=any(${ids}::uuid[])
      and status='UPLOAD_VERIFIED'
      and confirmed_by is not null
    order by id
  `;
  if (rows.length !== ids.length) throw new Error("Every referenced title-specific legal document must have a verified upload and confirmation.");
  return rows;
}

function event(
  tx: Sql,
  requestId: string,
  titleId: string,
  actorUserId: string,
  eventType: string,
  reason: string,
  beforeState: object,
  afterState: object,
) {
  return tx`
    insert into bridge_title_owner_transfer_events
      (request_id,title_id,actor_user_id,event_type,reason,before_state,after_state)
    values (
      ${requestId},${titleId},${actorUserId},${eventType},${reason},
      ${JSON.stringify(beforeState)}::jsonb,${JSON.stringify(afterState)}::jsonb
    )
  `;
}

export async function requestTitleOwnerTransfer(
  tx: Sql,
  actor: Awaited<ReturnType<typeof requireVerifiedActor>>,
  data: z.infer<typeof transferRequestInput>,
) {
  if (!ALLOWED_TITLES.has(data.titleId)) throw new Error("Title is outside the approved three-title scope.");
  if (actor.internalRole && !(data.titleId === "858f0ec5a11bc9acd2e9c20266541a3a" && actor.internalRole === "super_admin")) {
    throw new Error("Only the requested source account may submit this title transfer.");
  }
  const existing = await tx<TransferRow>`
    select * from bridge_title_owner_transfer_requests
    where idempotency_key=${data.idempotencyKey} limit 1
  `;
  if (existing[0]) {
    if (existing[0].requested_by !== actor.userId || existing[0].title_id !== data.titleId) {
      throw new Error("Idempotency key is already bound to another transfer request.");
    }
    return { requestId: existing[0].id, status: existing[0].status, idempotent: true };
  }

  const [title] = await tx<{
    id: string;
    name: string;
    owner_user_id: string;
    owner_account_type: string;
    owner_organization_id: string | null;
    updated_at: string | Date;
  }>`
    select id,name,owner_user_id,owner_account_type,owner_organization_id,updated_at
    from bridge_titles where id=${data.titleId} for update
  `;
  if (!title) throw new Error("Title not found.");
  const [expectedSource] = await tx<{ user_id: string }>`
    select user_id from bridge_profiles
    where lower(email)=lower(${SOURCE_EMAIL_BY_TITLE[data.titleId]}) limit 1
  `;
  if (!expectedSource) throw new Error("The requested source account profile does not exist.");
  const [destination] = await tx<{
    user_id: string;
    account_type: string;
    internal_role: string | null;
    email_verified: boolean;
  }>`
    select user_id,account_type,internal_role,email_verified from bridge_profiles
    where lower(email)=lower(${RECIPIENT_EMAIL}) limit 1
  `;
  if (!destination) throw new Error("The designated recipient profile does not exist.");
  const hold = await activeHold(tx, data.titleId);
  const policy = canRequestTitleOwnerTransfer({
    actor: {
      userId: actor.userId,
      role: actor.internalRole,
      accountType: actor.accountType,
      organizationId: actor.organizationId,
    },
    titleId: data.titleId,
    expectedSourceUserId: expectedSource.user_id,
    destinationUserId: destination.user_id,
    currentOwnerUserId: title.owner_user_id,
    currentOwnerAccountType: title.owner_account_type,
    currentOwnerOrganizationId: title.owner_organization_id,
    destinationAccountType: destination.account_type,
    destinationInternalRole: destination.internal_role,
    destinationEmailVerified: destination.email_verified,
    activeHold: Boolean(hold),
  });
  if (!policy.allowed) throw new Error(`Transfer blocked: ${policy.reason}`);
  if (await unresolvedClaim(tx, data.titleId)) throw new Error("Transfer blocked by an unresolved independent ownership claim.");

  const documents = await loadVerifiedEvidence(tx, data.titleId, data.evidenceDocumentIds);
  const requiredTypes = new Set(["OWNERSHIP_AGREEMENT", "CHAIN_OF_TITLE", "AUTHORIZATION_LETTER"]);
  if (!documents.some((document) => requiredTypes.has(document.document_type))) {
    throw new Error("At least one verified ownership agreement, chain-of-title, or authorization letter is required.");
  }

  const [created] = await tx<TransferRow>`
    insert into bridge_title_owner_transfer_requests (
      idempotency_key,title_id,source_owner_user_id,source_owner_account_type,
      source_owner_organization_id,destination_user_id,requested_by,evidence_document_ids,
      source_title_updated_at,status
    ) values (
      ${data.idempotencyKey},${data.titleId},${title.owner_user_id},${title.owner_account_type},
      ${title.owner_organization_id},${destination.user_id},${actor.userId},
      ${data.evidenceDocumentIds}::uuid[],${title.updated_at},'PENDING_LEGAL_REVIEW'
    ) returning *
  `;
  await event(tx, created.id, data.titleId, actor.userId, "REQUESTED",
    "Current title custodian submitted a three-title-scope transfer request.",
    { ownerUserId: title.owner_user_id, ownerAccountType: title.owner_account_type, ownerOrganizationId: title.owner_organization_id },
    { destinationUserId: destination.user_id, evidenceDocumentIds: data.evidenceDocumentIds, status: "PENDING_LEGAL_REVIEW" });
  await writeAudit({
    actorUserId: actor.userId,
    action: "title.owner_transfer.requested",
    entityType: "bridge_title_owner_transfer",
    entityId: created.id,
    metadata: { titleId: data.titleId, sourceOwnerUserId: title.owner_user_id, destinationUserId: destination.user_id, evidenceDocumentIds: data.evidenceDocumentIds },
  }, tx);
  return { requestId: created.id, status: created.status, idempotent: false };
}

export const submitTitleOwnerTransfer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(transferRequestInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => requestTitleOwnerTransfer(tx, actor, data));
  });

export async function reviewTitleOwnerTransfer(
  tx: Sql,
  actor: Awaited<ReturnType<typeof requireVerifiedActor>>,
  data: z.infer<typeof reviewInput>,
) {
  if (actor.internalRole !== "legal_reviewer") throw new Error("Only an independent Legal Reviewer may decide a title transfer.");
  const [request] = await tx<TransferRow>`
    select * from bridge_title_owner_transfer_requests where id=${data.requestId} for update
  `;
  if (!request) throw new Error("Transfer request not found.");
  if (request.status !== "PENDING_LEGAL_REVIEW") throw new Error("Transfer request is not awaiting Legal review.");
  const assignments = await tx<{ assigned_by: string }>`
    select assigned_by from bridge_title_legal_reviewer_assignments
    where title_id=${request.title_id} and reviewer_user_id=${actor.userId}
      and status='ACTIVE' and revoked_at is null
    order by assigned_at desc limit 1
  `;
  if (!assignments[0]) throw new Error("A current title-scoped Legal Reviewer assignment is required.");
  const documents = await loadVerifiedEvidence(tx, request.title_id, request.evidence_document_ids);
  const parties = documents.flatMap((document) => [document.submitted_by, document.confirmed_by ?? ""]);
  if (!canReviewTitleOwnerTransfer({
    actorRole: actor.internalRole,
    actorUserId: actor.userId,
    requestedBy: request.requested_by,
    sourceOwnerUserId: request.source_owner_user_id,
    destinationUserId: request.destination_user_id,
    evidenceParties: parties,
    assignedToTitle: true,
  }) || assignments[0].assigned_by === actor.userId) {
    throw new Error("Legal review conflict of interest detected.");
  }
  const hold = await activeHold(tx, request.title_id);
  if (hold || await unresolvedClaim(tx, request.title_id)) {
    throw new Error("Transfer is blocked by an active ownership hold or unresolved ownership claim.");
  }
  const [title] = await tx<{ owner_user_id: string; owner_account_type: string; owner_organization_id: string | null }>`
    select owner_user_id,owner_account_type,owner_organization_id
    from bridge_titles where id=${request.title_id} for update
  `;
  if (!title || title.owner_user_id !== request.source_owner_user_id ||
      title.owner_account_type !== request.source_owner_account_type ||
      title.owner_organization_id !== request.source_owner_organization_id) {
    throw new Error("Source ownership snapshot changed; Legal review is blocked pending reconciliation.");
  }
  const next = data.decision === "APPROVE" ? "APPROVED" : "REJECTED";
  await tx`
    update bridge_title_owner_transfer_requests
    set status=${next},legal_reviewer_user_id=${actor.userId},
      legal_decision=${data.decision},legal_reason=${data.reason},
      legal_reviewed_at=now(),updated_at=now()
    where id=${request.id}
  `;
  await event(tx, request.id, request.title_id, actor.userId,
    data.decision === "APPROVE" ? "LEGAL_APPROVED" : "LEGAL_REJECTED",
    data.reason, { status: request.status }, { status: next, legalReviewerUserId: actor.userId });
  await writeAudit({
    actorUserId: actor.userId,
    action: `title.owner_transfer.legal_${data.decision.toLowerCase()}`,
    entityType: "bridge_title_owner_transfer",
    entityId: request.id,
    metadata: { titleId: request.title_id, reason: data.reason },
  }, tx);
  return { requestId: request.id, status: next };
}

export const decideTitleOwnerTransfer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reviewInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => reviewTitleOwnerTransfer(tx, actor, data));
  });

export async function executeTitleOwnerTransfer(
  tx: Sql,
  actor: Awaited<ReturnType<typeof requireVerifiedActor>>,
  data: z.infer<typeof executeInput>,
) {
  if (actor.internalRole !== "super_admin") throw new Error("A separate Global Super Admin is required to execute the approved transfer.");
  const [request] = await tx<TransferRow>`
    select * from bridge_title_owner_transfer_requests where id=${data.requestId} for update
  `;
  if (!request) throw new Error("Transfer request not found.");
  if (request.status === "EXECUTED") return { requestId: request.id, status: "EXECUTED", idempotent: true };
  if (request.status !== "APPROVED" || !request.legal_reviewer_user_id) throw new Error("Independent Legal approval is required before execution.");
  if (!canExecuteTitleOwnerTransfer({
    actorRole: actor.internalRole,
    actorUserId: actor.userId,
    requestedBy: request.requested_by,
    sourceOwnerUserId: request.source_owner_user_id,
    destinationUserId: request.destination_user_id,
    legalReviewerUserId: request.legal_reviewer_user_id,
  })) throw new Error("Execution conflict of interest detected.");

  const hold = await activeHold(tx, request.title_id);
  if (hold || await unresolvedClaim(tx, request.title_id)) throw new Error("Transfer blocked by an active ownership hold or unresolved ownership claim.");
  const [title] = await tx<{
    owner_user_id: string; owner_account_type: string; owner_organization_id: string | null;
    updated_at: string | Date;
  }>`
    select owner_user_id,owner_account_type,owner_organization_id,updated_at
    from bridge_titles where id=${request.title_id} for update
  `;
  if (!title || title.owner_user_id !== request.source_owner_user_id ||
      title.owner_account_type !== request.source_owner_account_type ||
      title.owner_organization_id !== request.source_owner_organization_id ||
      new Date(title.updated_at).getTime() !== new Date(request.source_title_updated_at).getTime()) {
    throw new Error("Source title snapshot changed; execution is blocked to preserve atomicity.");
  }
  const [destination] = await tx<{ user_id: string; account_type: string; internal_role: string | null; email_verified: boolean }>`
    select user_id,account_type,internal_role,email_verified from bridge_profiles
    where user_id=${request.destination_user_id} and lower(email)=lower(${RECIPIENT_EMAIL})
    for update
  `;
  if (!destination || destination.account_type !== "independent_creator" || destination.internal_role !== null || !destination.email_verified) {
    throw new Error("Recipient identity or account type is no longer valid.");
  }
  await loadVerifiedEvidence(tx, request.title_id, request.evidence_document_ids);
  const beforeState = {
    ownerUserId: title.owner_user_id,
    ownerAccountType: title.owner_account_type,
    ownerOrganizationId: title.owner_organization_id,
  };
  const afterState = {
    ownerUserId: destination.user_id,
    ownerAccountType: "independent_creator",
    ownerOrganizationId: null,
  };
  const updated = await tx<{ id: string }>`
    update bridge_titles
    set owner_user_id=${destination.user_id},
        owner_account_type='independent_creator',
        owner_organization_id=null,
        updated_at=now()
    where id=${request.title_id}
      and owner_user_id=${request.source_owner_user_id}
      and owner_account_type=${request.source_owner_account_type}
      and owner_organization_id is not distinct from ${request.source_owner_organization_id}::uuid
    returning id
  `;
  if (!updated[0]) throw new Error("Atomic title owner update failed; no transfer was committed.");
  await tx`
    update bridge_title_owner_transfer_requests
    set status='EXECUTED',executed_by=${actor.userId},executed_at=now(),updated_at=now()
    where id=${request.id} and status='APPROVED'
  `;
  await event(tx, request.id, request.title_id, actor.userId, "EXECUTED",
    "Approved title-record custodian association transferred; legal rights and commercial state unchanged.",
    beforeState, afterState);
  await writeAudit({
    actorUserId: actor.userId,
    action: "title.owner_transfer.executed",
    entityType: "bridge_title_owner_transfer",
    entityId: request.id,
    metadata: { titleId: request.title_id, beforeState, afterState, legalReviewerUserId: request.legal_reviewer_user_id },
  }, tx);
  return { requestId: request.id, status: "EXECUTED", idempotent: false };
}

export const executeApprovedTitleOwnerTransfer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(executeInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    return (await getSql()).transaction((tx) => executeTitleOwnerTransfer(tx, actor, data));
  });
