import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { writeAudit } from "./audit";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { assertSafeDraftArchive, assertSafeDraftRestore } from "./title-archive-policy";
import { rejectPermanentTitleDeletion } from "./title-deletion-policy";

function requireArchiveSuperAdmin(actor: Awaited<ReturnType<typeof requireVerifiedActor>>) {
  if (actor.internalRole !== "super_admin") throw new Error("Global Super Admin access required");
}

export const listTitleArchiveRecords = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireArchiveSuperAdmin(actor);
    const sql = await getSql();
    const rows = await sql<{
      id: string; name: string; year: number | null; status: string;
      owner_user_id: string; owner_name: string | null; owner_email: string | null;
      archived_at: string | null; archive_reason: string | null;
    }>`
      select t.id, t.name, t.year, t.status, t.owner_user_id,
        p.display_name as owner_name, p.email as owner_email,
        t.archived_at::text, t.archive_reason
      from bridge_titles t
      left join bridge_profiles p on p.user_id = t.owner_user_id
      where t.status = 'DRAFT'
      order by (t.archived_at is not null), t.updated_at desc
      limit 200
    `;
    return { titles: rows };
  });

export const archiveDraftTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    id: z.string().min(8).max(128),
    confirmation: z.string().min(1).max(160),
    reason: z.string().trim().min(3).max(2000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireArchiveSuperAdmin(actor);
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; name: string; status: string; owner_user_id: string;
        owner_organization_id: string | null; archived_at: string | null;
        merged_into_title_id: string | null; poster_key: string | null; master_key: string | null;
      }>`
        select id, name, status, owner_user_id, owner_organization_id::text,
          archived_at::text, merged_into_title_id, poster_key, master_key
        from bridge_titles where id = ${data.id} for update
      `;
      const title = rows[0];
      if (!title) throw new Error("Title not found");
      if (title.name.trim() !== data.confirmation.trim()) {
        throw new Error("Type the exact title name to confirm archival");
      }
      const dependencyRows = await tx<{ blockers: string[] }>`
        select public.bridge_title_archive_dependency_blockers_for_safe_archive(${title.id}) as blockers
      `;
      const legal = await tx<{ status: string }>`
        select status from bridge_legal_cases where title_id = ${title.id}
      `;
      const grants = await tx<{ status: string }>`
        select status from bridge_rights_grants where title_id = ${title.id}
      `;
      assertSafeDraftArchive({
        status: title.status,
        archivedAt: title.archived_at,
        mergedIntoTitleId: title.merged_into_title_id,
        posterKey: title.poster_key,
        masterKey: title.master_key,
        blockers: dependencyRows[0]?.blockers ?? ["archive_dependency_scan_unavailable"],
        legalCaseStatuses: legal.map((row) => row.status),
        rightsGrantStatuses: grants.map((row) => row.status),
      });
      const previousState = {
        id: title.id, name: title.name, status: title.status,
        archivedAt: null, ownerUserId: title.owner_user_id,
        ownerOrganizationId: title.owner_organization_id,
      };
      await tx`
        update bridge_titles
        set archived_at = now(), archived_by = ${actor.userId},
            archive_reason = ${data.reason.trim()}, previous_status = 'DRAFT',
            updated_at = now()
        where id = ${title.id} and archived_at is null and status = 'DRAFT'
      `;
      const newState = {
        ...previousState, archivedAt: new Date().toISOString(),
        archivedBy: actor.userId, archiveReason: data.reason.trim(),
      };
      await tx`
        insert into bridge_title_archive_events
          (title_id, action, actor_user_id, actor_role, organization_id,
           previous_state, new_state, reason)
        values (
          ${title.id}, 'ARCHIVED', ${actor.userId}, ${actor.internalRole},
          ${title.owner_organization_id}::uuid,
          ${JSON.stringify(previousState)}::jsonb,
          ${JSON.stringify(newState)}::jsonb, ${data.reason.trim()}
        )
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "title.archived",
        entityType: "bridge_title", entityId: title.id,
        metadata: {
          ownerUserId: title.owner_user_id,
          dependencyScan: "ZERO_LINKED_DEPENDENCIES_REQUIRED",
          linkedDependencyCount: dependencyRows[0]?.blockers?.length ?? null,
          reason: data.reason.trim(),
        },
      }, tx);
    });
    return { archived: true };
  });

export const restoreArchivedDraftTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    id: z.string().min(8).max(128),
    confirmation: z.string().min(1).max(160),
    reason: z.string().trim().min(3).max(2000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireArchiveSuperAdmin(actor);
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; name: string; status: string; owner_user_id: string;
        owner_organization_id: string | null; archived_at: string | null;
        archived_by: string | null; archive_reason: string | null; previous_status: string | null;
        merged_into_title_id: string | null; poster_key: string | null; master_key: string | null;
      }>`
        select id, name, status, owner_user_id, owner_organization_id::text,
          archived_at::text, archived_by, archive_reason, previous_status,
          merged_into_title_id, poster_key, master_key
        from bridge_titles where id = ${data.id} for update
      `;
      const title = rows[0];
      if (!title || !title.archived_at) throw new Error("Archived title not found");
      if (title.name.trim() !== data.confirmation.trim()) {
        throw new Error("Type the exact title name to confirm restoration");
      }
      if (title.previous_status !== "DRAFT") {
        throw new Error("Only archived DRAFT titles can be restored by this workflow");
      }
      const dependencyRows = await tx<{ blockers: string[] }>`
        select public.bridge_title_archive_dependency_blockers_for_safe_archive(${title.id}) as blockers
      `;
      const legal = await tx<{ status: string }>`
        select status from bridge_legal_cases where title_id = ${title.id}
      `;
      const grants = await tx<{ status: string }>`
        select status from bridge_rights_grants where title_id = ${title.id}
      `;
      assertSafeDraftRestore({
        status: title.status,
        archivedAt: title.archived_at,
        mergedIntoTitleId: title.merged_into_title_id,
        posterKey: title.poster_key,
        masterKey: title.master_key,
        blockers: dependencyRows[0]?.blockers ?? ["archive_dependency_scan_unavailable"],
        legalCaseStatuses: legal.map((row) => row.status),
        rightsGrantStatuses: grants.map((row) => row.status),
      });
      const previousState = {
        id: title.id, name: title.name, status: title.status,
        archivedAt: title.archived_at, archivedBy: title.archived_by,
        archiveReason: title.archive_reason,
      };
      await tx`
        update bridge_titles
        set archived_at = null, archived_by = null, archive_reason = null,
            previous_status = null, updated_at = now()
        where id = ${title.id} and archived_at is not null
      `;
      const newState = { id: title.id, name: title.name, status: "DRAFT", archivedAt: null };
      await tx`
        insert into bridge_title_archive_events
          (title_id, action, actor_user_id, actor_role, organization_id,
           previous_state, new_state, reason)
        values (
          ${title.id}, 'RESTORED', ${actor.userId}, ${actor.internalRole},
          ${title.owner_organization_id}::uuid,
          ${JSON.stringify(previousState)}::jsonb,
          ${JSON.stringify(newState)}::jsonb, ${data.reason.trim()}
        )
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "title.restored",
        entityType: "bridge_title", entityId: title.id,
        metadata: { ownerUserId: title.owner_user_id, reason: data.reason.trim() },
      }, tx);
    });
    return { restored: true };
  });

export const deleteTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(8), confirmation: z.string().min(1).max(160) }))
  .handler(async () => {
    // Permanent deletion remains disabled. Archive/restore never deletes linked
    // legal cases, rights grants, intake records, assets, or title history.
    rejectPermanentTitleDeletion();
  });
