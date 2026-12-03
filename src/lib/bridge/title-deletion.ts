import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { canMutateTitle, hasPermission } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";
import { assertDraftArchiveAllowed } from "./title-deletion-policy";

async function hasArchiveColumns() {
  const sql = await getSql();
  const rows = await sql<{ exists: boolean }>`
    select exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='bridge_titles'
        and column_name='archived_at'
    ) as exists
  `;
  return Boolean(rows[0]?.exists);
}

export const deleteTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(8), confirmation: z.string().min(1).max(160) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!(await hasArchiveColumns())) throw new Error("Draft archive migration is not installed in this environment.");
    const title = await loadTitle(data.id);
    if (!title) throw new Error("Not found");
    if (!canMutateTitle(actor, title, "title.archive_own_draft", "title.archive_draft")) throw new Error("Forbidden");
    assertDraftArchiveAllowed({ status: title.status, archivedAt: title.archivedAt, titleName: title.name, confirmation: data.confirmation });
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const [locked] = await tx<{ status: string; archived_at: string | Date | null; name: string }>`
        select status, archived_at, name from bridge_titles where id=${title.id} for update
      `;
      if (!locked) throw new Error("Not found");
      assertDraftArchiveAllowed({ status: locked.status, archivedAt: locked.archived_at ? String(locked.archived_at) : null, titleName: locked.name, confirmation: data.confirmation });
      await tx`update bridge_titles set archived_at=now(), archived_by=${actor.userId}, updated_at=now() where id=${title.id} and status='DRAFT' and archived_at is null`;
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
    if (!(await hasArchiveColumns())) throw new Error("Draft archive migration is not installed in this environment.");
    const title = await loadTitle(data.id, true);
    if (!title || title.status !== "DRAFT" || !title.archivedAt) throw new Error("Archived draft not found");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const [locked] = await tx<{ status: string; archived_at: string | Date | null }>`select status, archived_at from bridge_titles where id=${title.id} for update`;
      if (!locked || locked.status !== "DRAFT" || !locked.archived_at) throw new Error("Archived draft changed; refresh before retrying");
      await tx`update bridge_titles set archived_at=null, archived_by=null, updated_at=now() where id=${title.id} and status='DRAFT' and archived_at is not null`;
      await writeAudit({ actorUserId: actor.userId, action: "title.restore_draft", entityType: "bridge_title", entityId: title.id, metadata: { titleName: title.name } }, tx);
    });
    return { restored: true, titleId: title.id };
  });