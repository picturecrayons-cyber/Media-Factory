import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { signUpload, verifyObject } from "./oci-object-storage.server";

// Backend foundation only. Keep these server functions out of customer UI flows
// until payment grants, transfer-size abuse protection and storage economics gates pass.
type StorageOwnerScope = {
  ownerType: "CREATOR" | "STUDIO";
  ownerUserId: string | null;
  organizationId: string | null;
};

function storageOwnerScope(actor: Awaited<ReturnType<typeof requireVerifiedActor>>): StorageOwnerScope {
  if (!actor.emailVerified || actor.internalRole) throw new Error("Creator or Studio account required");
  if (actor.accountType === "independent_creator") {
    return { ownerType: "CREATOR", ownerUserId: actor.userId, organizationId: null };
  }
  if (actor.accountType === "studio" && actor.organizationId) {
    return { ownerType: "STUDIO", ownerUserId: null, organizationId: actor.organizationId };
  }
  throw new Error("An active verified Creator or Studio workspace is required");
}

const requestInput = z.object({
  byteSize: z.number().int().positive().max(500 * 1024 ** 3),
  contentType: z.string().min(3).max(120),
  idempotencyKey: z.string().min(16).max(160).regex(/^[A-Za-z0-9._:-]+$/),
});

export const requestWorkspaceStorageUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(requestInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const scope = storageOwnerScope(actor);
    const sql = await getSql();
    const objectKey = `bridge-workspaces/${scope.ownerType.toLowerCase()}/${scope.ownerUserId ?? scope.organizationId}/${randomUUID()}`;

    const reservation = await sql.transaction(async (tx) => {
      // Serialize duplicate requests before checking the idempotency record.
      await tx.query(
        "select pg_advisory_xact_lock(hashtext($1))",
        [`workspace-storage:${scope.ownerType}:${scope.ownerUserId ?? scope.organizationId}:${data.idempotencyKey}`],
      );
      const existing = await tx.query<{
        id: string; object_key: string; requested_bytes: number; content_type: string; status: string; expires_at: string;
      }>(
        `select id, object_key, requested_bytes, content_type, status, expires_at
           from public.bridge_storage_upload_reservations
          where owner_type=$1
            and owner_user_id is not distinct from $2
            and organization_id is not distinct from $3
            and idempotency_key=$4
          limit 1 for update`,
        [scope.ownerType, scope.ownerUserId, scope.organizationId, data.idempotencyKey],
      );
      if (existing[0]) {
        if (existing[0].status !== "RESERVED" || new Date(existing[0].expires_at).getTime() <= Date.now()) {
          throw new Error("STORAGE_RESERVATION_NOT_REUSABLE");
        }
        if (Number(existing[0].requested_bytes) !== data.byteSize || existing[0].content_type !== data.contentType) {
          throw new Error("STORAGE_IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_UPLOAD");
        }
        return existing[0];
      }

      const entitlements = await tx.query<{
        id: string; allocated_bytes: number;
      }>(
        `select e.id, e.allocated_bytes
           from public.bridge_storage_entitlements e
           join public.bridge_storage_plans p on p.id=e.plan_id
          where e.owner_type=$1
            and e.owner_user_id is not distinct from $2
            and e.organization_id is not distinct from $3
            and e.status='ACTIVE'
            and (e.starts_at is null or e.starts_at <= now())
            and (e.ends_at is null or e.ends_at > now())
            and p.account_type = case e.owner_type when 'CREATOR' then 'independent_creator' else 'studio' end
            and p.status='ACTIVE'
            and (p.effective_from is null or p.effective_from <= now())
            and (p.effective_to is null or p.effective_to > now())
          order by e.granted_at desc nulls last, e.created_at desc
          limit 1 for update of e`,
        [scope.ownerType, scope.ownerUserId, scope.organizationId],
      );
      const entitlement = entitlements[0];
      if (!entitlement) throw new Error("ACTIVE_STORAGE_ENTITLEMENT_REQUIRED");

      const usage = await tx.query<{ used_bytes: string; reserved_bytes: string }>(
        `select
            coalesce((select sum(byte_size) from public.bridge_storage_objects
              where entitlement_id=$1 and status in ('VERIFIED','QUARANTINED')),0)::text as used_bytes,
            coalesce((select sum(requested_bytes) from public.bridge_storage_upload_reservations
              where entitlement_id=$1 and status='RESERVED' and expires_at > now()),0)::text as reserved_bytes`,
        [entitlement.id],
      );
      const used = BigInt(usage[0]?.used_bytes ?? "0");
      const reserved = BigInt(usage[0]?.reserved_bytes ?? "0");
      const allocated = BigInt(entitlement.allocated_bytes);
      if (BigInt(data.byteSize) > allocated - used - reserved) {
        throw new Error("STORAGE_QUOTA_EXCEEDED");
      }

      const rows = await tx.query<{ id: string; object_key: string; requested_bytes: number; status: string; expires_at: string }>(
        `insert into public.bridge_storage_upload_reservations
          (entitlement_id,owner_type,owner_user_id,organization_id,object_key,content_type,requested_bytes,idempotency_key,expires_at,created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '30 minutes',$9)
         returning id,object_key,requested_bytes,status,expires_at`,
        [entitlement.id, scope.ownerType, scope.ownerUserId, scope.organizationId, objectKey,
          data.contentType, data.byteSize, data.idempotencyKey, actor.userId],
      );
      const created = rows[0];
      await tx.query(
        `insert into public.bridge_storage_usage_events
          (owner_type,owner_user_id,organization_id,entitlement_id,reservation_id,event_type,byte_delta,idempotency_key,created_by)
         values ($1,$2,$3,$4,$5,'RESERVED',$6,$7,$8)`,
        [scope.ownerType, scope.ownerUserId, scope.organizationId, entitlement.id, created.id,
          data.byteSize, `reserve:${created.id}`, actor.userId],
      );
      return created;
    });

    try {
      const signed = await signUpload({ key: reservation.object_key, contentType: data.contentType, expiresIn: 1800 });
      await sql.query(
        "update public.bridge_storage_upload_reservations set bucket_name=$2 where id=$1 and status='RESERVED'",
        [reservation.id, signed.bucket],
      );
      await writeAudit({
        actorUserId: actor.userId,
        action: "storage.workspace_upload_reserved",
        entityType: "bridge_storage_upload_reservation",
        entityId: reservation.id,
        metadata: { ownerType: scope.ownerType, requestedBytes: data.byteSize },
      });
      return { reservationId: reservation.id, ...signed, expiresAt: reservation.expires_at };
    } catch (error) {
      await releaseWorkspaceReservation(reservation.id, actor.userId, scope, "SIGNING_FAILED");
      throw error;
    }
  });

const confirmInput = z.object({ reservationId: z.string().uuid() });

export const confirmWorkspaceStorageUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(confirmInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const scope = storageOwnerScope(actor);
    const sql = await getSql();
    const rows = await sql.query<{
      id: string; entitlement_id: string; object_key: string; content_type: string; bucket_name: string | null;
      requested_bytes: number; status: string; expires_at: string;
    }>(
      `select r.id,r.entitlement_id,r.object_key,r.content_type,r.bucket_name,r.requested_bytes,r.status,r.expires_at
         from public.bridge_storage_upload_reservations r
        where r.id=$1 and r.owner_type=$2
          and r.owner_user_id is not distinct from $3
          and r.organization_id is not distinct from $4
          and r.created_by=$5 limit 1`,
      [data.reservationId, scope.ownerType, scope.ownerUserId, scope.organizationId, actor.userId],
    );
    const reservation = rows[0];
    if (!reservation) throw new Error("STORAGE_RESERVATION_NOT_FOUND");
    if (reservation.status === "VERIFIED") return { verified: true, duplicate: true };
    if (reservation.status === "QUARANTINED") return { verified: false, quarantined: true, duplicate: true };
    if (reservation.status !== "RESERVED" || new Date(reservation.expires_at).getTime() <= Date.now()) {
      throw new Error("STORAGE_RESERVATION_NOT_ACTIVE");
    }

    // verifyObject reads the provider's authoritative HEAD metadata. Browser-supplied
    // byte counts are never accepted as final usage.
    if (!reservation.bucket_name) throw new Error("STORAGE_BUCKET_NOT_RECORDED");
    const verified = await verifyObject(reservation.object_key, reservation.content_type, reservation.bucket_name);
    if (!Number.isSafeInteger(verified.byteSize) || verified.byteSize <= 0) {
      throw new Error("OCI_VERIFIED_SIZE_INVALID");
    }

    const result = await sql.transaction(async (tx) => {
      const locked = await tx.query<{ status: string; requested_bytes: number; entitlement_id: string; owner_type: string; owner_user_id: string | null; organization_id: string | null; created_by: string; expires_at: string }>(
        "select status,requested_bytes,entitlement_id,owner_type,owner_user_id,organization_id,created_by,expires_at from public.bridge_storage_upload_reservations where id=$1 for update",
        [reservation.id],
      );
      if (!locked[0]) throw new Error("STORAGE_RESERVATION_NOT_FOUND");
      if (locked[0].status === "VERIFIED") return { verified: true, quarantined: false, duplicate: true };
      if (locked[0].status === "QUARANTINED") return { verified: false, quarantined: true, duplicate: true };
      if (locked[0].status !== "RESERVED" || new Date(locked[0].expires_at).getTime() <= Date.now()) {
        throw new Error("STORAGE_RESERVATION_NOT_ACTIVE");
      }
      if (locked[0].owner_type !== scope.ownerType || locked[0].owner_user_id !== scope.ownerUserId ||
          locked[0].organization_id !== scope.organizationId || locked[0].created_by !== actor.userId) {
        throw new Error("STORAGE_RESERVATION_FORBIDDEN");
      }

      const entitlementRows = await tx.query<{
        allocated_bytes: number; status: string; starts_at: string | null; ends_at: string | null;
        plan_status: string; effective_from: string | null; effective_to: string | null; account_type: string;
      }>(
        `select e.allocated_bytes,e.status,e.starts_at,e.ends_at,
                p.status as plan_status,p.effective_from,p.effective_to,p.account_type
           from public.bridge_storage_entitlements e
           join public.bridge_storage_plans p on p.id=e.plan_id
          where e.id=$1
            and p.account_type = case e.owner_type when 'CREATOR' then 'independent_creator' else 'studio' end
          for update of e`,
        [locked[0].entitlement_id],
      );
      const entitlement = entitlementRows[0];
      if (!entitlement) throw new Error("STORAGE_ENTITLEMENT_NOT_FOUND");
      const now = Date.now();
      const entitlementActive = entitlement.status === "ACTIVE" && entitlement.plan_status === "ACTIVE" &&
        (!entitlement.starts_at || new Date(entitlement.starts_at).getTime() <= now) &&
        (!entitlement.ends_at || new Date(entitlement.ends_at).getTime() > now) &&
        (!entitlement.effective_from || new Date(entitlement.effective_from).getTime() <= now) &&
        (!entitlement.effective_to || new Date(entitlement.effective_to).getTime() > now);

      const usageRows = await tx.query<{ used_bytes: string; reserved_bytes: string }>(
        `select
          coalesce((select sum(byte_size) from public.bridge_storage_objects where entitlement_id=$1 and status in ('VERIFIED','QUARANTINED')),0)::text as used_bytes,
          coalesce((select sum(requested_bytes) from public.bridge_storage_upload_reservations where entitlement_id=$1 and status='RESERVED' and id<>$2 and expires_at>now()),0)::text as reserved_bytes`,
        [locked[0].entitlement_id, reservation.id],
      );
      const available = BigInt(entitlement.allocated_bytes) -
        BigInt(usageRows[0]?.used_bytes ?? "0") -
        BigInt(usageRows[0]?.reserved_bytes ?? "0");
      const quarantined = !entitlementActive ||
        BigInt(verified.byteSize) > BigInt(locked[0].requested_bytes) ||
        BigInt(verified.byteSize) > available;
      const objectRows = await tx.query<{ id: string }>(
        `insert into public.bridge_storage_objects
          (entitlement_id,reservation_id,owner_type,owner_user_id,organization_id,bucket_name,object_key,content_type,byte_size,etag,status,verified_at,created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now(),$12)
         on conflict (object_key) do nothing returning id`,
        [locked[0].entitlement_id, reservation.id, scope.ownerType, scope.ownerUserId, scope.organizationId,
          reservation.bucket_name, reservation.object_key, verified.contentType, verified.byteSize, verified.etag,
          quarantined ? "QUARANTINED" : "VERIFIED", actor.userId],
      );
      if (!objectRows[0]) throw new Error("STORAGE_OBJECT_ALREADY_REGISTERED");
      await tx.query(
        "update public.bridge_storage_upload_reservations set status=$2,completed_at=now() where id=$1",
        [reservation.id, quarantined ? "QUARANTINED" : "VERIFIED"],
      );
      await tx.query(
        `insert into public.bridge_storage_usage_events
          (owner_type,owner_user_id,organization_id,entitlement_id,reservation_id,object_id,event_type,byte_delta,idempotency_key,evidence,created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
        [scope.ownerType, scope.ownerUserId, scope.organizationId, locked[0].entitlement_id, reservation.id,
          objectRows[0].id, quarantined ? "QUARANTINED" : "UPLOAD_VERIFIED", verified.byteSize,
          `confirm:${reservation.id}`, JSON.stringify({ etag: verified.etag, byteSize: verified.byteSize }), actor.userId],
      );
      return { verified: !quarantined, quarantined, duplicate: false };
    });

    await writeAudit({
      actorUserId: actor.userId,
      action: result.quarantined ? "storage.workspace_upload_quarantined" : "storage.workspace_upload_verified",
      entityType: "bridge_storage_object",
      entityId: reservation.id,
      metadata: { byteSize: verified.byteSize, ownerType: scope.ownerType },
    });
    return result;
  });

export async function releaseWorkspaceReservation(
  reservationId: string,
  actorUserId: string,
  scope: StorageOwnerScope,
  reason = "CLIENT_ABORTED",
) {
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const rows = await tx.query<{
      id: string; owner_type: "CREATOR" | "STUDIO"; owner_user_id: string | null;
      organization_id: string | null; entitlement_id: string; requested_bytes: number; status: string;
    }>(
      "select id,owner_type,owner_user_id,organization_id,entitlement_id,requested_bytes,status from public.bridge_storage_upload_reservations where id=$1 for update",
      [reservationId],
    );
    const reservation = rows[0];
    if (!reservation || reservation.status !== "RESERVED") return false;
    const scopeMatches = reservation.owner_type === scope.ownerType &&
      reservation.owner_user_id === scope.ownerUserId &&
      reservation.organization_id === scope.organizationId &&
      (reservation.owner_type !== "CREATOR" || reservation.owner_user_id === actorUserId);
    if (!scopeMatches) throw new Error("STORAGE_RESERVATION_FORBIDDEN");
    await tx.query(
      "update public.bridge_storage_upload_reservations set status='RELEASED',completed_at=now() where id=$1",
      [reservationId],
    );
    await tx.query(
      `insert into public.bridge_storage_usage_events
        (owner_type,owner_user_id,organization_id,entitlement_id,reservation_id,event_type,byte_delta,idempotency_key,created_by,evidence)
       values ($1,$2,$3,$4,$5,'RESERVATION_RELEASED',$6,$7,$8,$9::jsonb)
       on conflict (idempotency_key) do nothing`,
      [reservation.owner_type, reservation.owner_user_id, reservation.organization_id, reservation.entitlement_id,
        reservation.id, -Number(reservation.requested_bytes), `release:${reservation.id}`, actorUserId,
        JSON.stringify({ reason })],
    );
    return true;
  });
}

export const releaseWorkspaceStorageUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(confirmInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const scope = storageOwnerScope(actor);
    const sql = await getSql();
    const owns = await sql.query<{ id: string }>(
      `select id from public.bridge_storage_upload_reservations
        where id=$1 and owner_type=$2 and owner_user_id is not distinct from $3
          and organization_id is not distinct from $4 and created_by=$5 limit 1`,
      [data.reservationId, scope.ownerType, scope.ownerUserId, scope.organizationId, actor.userId],
    );
    if (!owns[0]) throw new Error("STORAGE_RESERVATION_NOT_FOUND");
    return { released: await releaseWorkspaceReservation(data.reservationId, actor.userId, scope) };
  });
