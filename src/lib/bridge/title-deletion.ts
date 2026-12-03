import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { canMutateTitle, hasPermission } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";
import { assertDraftArchiveAllowed, assertNoArchiveDependencies } from "./title-deletion-policy";

async function hasArchiveSchema() {
  const sql = await getSql();
  const rows = await sql<{ columns_ok: boolean; events_ok: boolean; blocker_ok: boolean }>`
    select
      (select count(*) = 4 from information_schema.columns
       where table_schema='public' and table_name='bridge_titles'
         and column_name in ('archived_at','archived_by','archive_reason','previous_status')) as columns_ok,
      to_regclass('public.bridge_title_archive_events') is not null as events_ok,
      to_regprocedure('public.bridge_title_archive_dependency_blockers(text)') is not null as blocker_ok
  `;
  return Boolean(rows[0]?.columns_ok && rows[0]?.events_ok && rows[0]?.blocker_ok);
}

function requireArchiveSchema(ready: boolean) {
  if (!ready) throw new Error("The existing Bridge archive workflow is not fully installed in this environment.");
}

const ARCHIVE_REASON = "Draft deleted from the authorized Bridge title workspace.";
const RESTORE_REASON = "Archived draft restored by Super Admin.";

export const deleteTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(8), confirmation: z.string().min(1).max(160) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const schemaRows = await sql<{ ready: boolean }>`
      select to_regclass('public.bridge_title_archive_events') is not null
        and to_regprocedure('public.bridge_title_archive_dependency_blockers(text)') is not null
        and (select count(*) = 4 from information_schema.columns where table_schema='public' and table_name='bridge_titles' and column_name in ('archived_at','archived_by','archive_reason','previous_status')) as ready
    `;
    requireArchiveSchema(Boolean(schemaRows[0]?.ready));
    const title = await loadTitle(data.id);
    if (!title) throw new Error("Not found");
    if (!canMutateTitle(actor, title, "title.archive_own_draft", "title.archive_draft")) throw new Error("Forbidden");
    assertDraftArchiveAllowed({ status: title.status, archivedAt: title.archivedAt, titleName: title.name, confirmation: data.confirmation });
    await sql.transaction(async (tx) => {
      const [locked] = await tx<{ status: string; archived_at: string | Date | null; archived_by: string | null; name: string; archive_reason: string | null; previous_status: string | null }>`
        select status, archived_at, archived_by, name, archive_reason, previous_status from bridge_titles where id=${title.id} for update
      `;
      if (!locked) throw new Error("Not found");
      assertDraftArchiveAllowed({ status: locked.status, archivedAt: locked.archived_at ? String(locked.archived_at) : null, titleName: locked.name, confirmation: data.confirmation });
      const [dependencyRow] = await tx<{ blockers: string[] }>`
        select public.bridge_title_archive_dependency_blockers(${title.id}) as blockers
      `;
      assertNoArchiveDependencies(dependencyRow?.blockers ?? []);
      const previousState = { status: locked.status, archivedAt: null, archivedBy: null };
      const newState = { status: locked.status, archivedAt: "set", archivedBy: actor.userId, archiveReason: ARCHIVE_REASON, previousStatus: locked.status };
      await tx`update bridge_titles set archived_at=now(), archived_by=${actor.userId}, archive_reason=${ARCHIVE_REASON}, previous_status=${locked.status}, updated_at=now() where id=${title.id} and status='DRAFT' and archived_at is null`;
      await tx`insert into bridge_title_archive_events (title_id, action, actor_user_id, actor_role, organization_id, previous_state, new_state, reason) values (${title.id}, 'ARCHIVED', ${actor.userId}, ${actor.internalRole ?? actor.accountType}, ${actor.organizationId ?? null}, ${JSON.stringify(previousState)}::jsonb, ${JSON.stringify(newState)}::jsonb, ${ARCHIVE_REASON})`;
      await writeAudit({ actorUserId: actor.userId, action: "title.archive_draft", entityType: "bridge_title", entityId: title.id, metadata: { titleName: title.name, reversible: true, storageObjectsPreserved: true } }, tx);
    });
    return { archived: true, titleId: title.id };
  });

export const restoreDraftTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin" || !hasPermission(actor, "title.archive_draft")) throw new Error("Forbidden");
    const sql = await getSql();
    const schemaRows = await sql<{ ready: boolean }>`
      select to_regclass('public.bridge_title_archive_events') is not null
        and to_regprocedure('public.bridge_title_archive_dependency_blockers(text)') is not null
        and (select count(*) = 4 from information_schema.columns where table_schema='public' and table_name='bridge_titles' and column_name in ('archived_at','archived_by','archive_reason','previous_status')) as ready
    `;
    requireArchiveSchema(Boolean(schemaRows[0]?.ready));
    const title = await loadTitle(data.id, true);
    if (!title || title.status !== "DRAFT" || !title.archivedAt) throw new Error("Archived draft not found");
    await sql.transaction(async (tx) => {
      const [locked] = await tx<{ status: string; archived_at: string | Date | null; archived_by: string | null; archive_reason: string | null; previous_status: string | null; name: string }>`select status, archived_at, archived_by, archive_reason, previous_status, name from bridge_titles where id=${title.id} for update`;
      if (!locked || locked.status !== "DRAFT" || !locked.archived_at) throw new Error("Archived draft changed; refresh before retrying");
      const [dependencyRow] = await tx<{ blockers: string[] }>`select public.bridge_title_archive_dependency_blockers(${title.id}) as blockers`;
      assertNoArchiveDependencies(dependencyRow?.blockers ?? []);
      const previousState = { status: locked.status, archivedAt: String(locked.archived_at), archivedBy: locked.archived_by, archiveReason: locked.archive_reason, previousStatus: locked.previous_status };
      const newState = { status: locked.status, archivedAt: null, archivedBy: null, archiveReason: null, previousStatus: null };
      await tx`update bridge_titles set archived_at=null, archived_by=null, archive_reason=null, previous_status=null, updated_at=now() where id=${title.id} and status='DRAFT' and archived_at is not null`;
      await tx`insert into bridge_title_archive_events (title_id, action, actor_user_id, actor_role, organization_id, previous_state, new_state, reason) values (${title.id}, 'RESTORED', ${actor.userId}, ${actor.internalRole}, ${actor.organizationId ?? null}, ${JSON.stringify(previousState)}::jsonb, ${JSON.stringify(newState)}::jsonb, ${RESTORE_REASON})`;
      await writeAudit({ actorUserId: actor.userId, action: "title.restore_draft", entityType: "bridge_title", entityId: title.id, metadata: { titleName: title.name } }, tx);
    });
    return { restored: true, titleId: title.id };
  });