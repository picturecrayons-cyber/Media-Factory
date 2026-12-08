import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { canOperateOnTitle } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";

const input = z.object({ titleId: z.string().min(8).max(160) });

/**
 * Starts or resumes the one active title-scoped ingest session.
 * This session is for Creator/Studio title uploads and is deliberately
 * separate from bridge_dit_ingest_sessions (camera-card evidence).
 */
export const startOrResumeTitleIngest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(input)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "asset.sign_upload", "title.ingest_internal")) {
      throw new Error("Not found");
    }
    if (!["DRAFT", "UPLOADING", "PREPARING"].includes(title.status)) {
      throw new Error("Title ingest is closed for this lifecycle status");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      await tx`select id from bridge_titles where id = ${title.id} for update`;
      const existing = await tx<{
        id: string;
        status: string;
        started_at: string | Date;
      }>`select id, status, started_at from bridge_title_ingest_sessions
        where title_id = ${title.id} and status = 'ACTIVE' limit 1 for update`;
      if (existing[0]) {
        return {
          sessionId: existing[0].id,
          status: existing[0].status,
          startedAt: existing[0].started_at instanceof Date
            ? existing[0].started_at.toISOString()
            : String(existing[0].started_at),
          resumed: true,
        };
      }
      const rows = await tx<{
        id: string;
        started_at: string | Date;
      }>`insert into bridge_title_ingest_sessions
        (title_id, owner_user_id, owner_organization_id, started_by)
        values (${title.id}, ${title.ownerUserId}, ${title.ownerOrganizationId ?? null}, ${actor.userId})
        returning id, started_at`;
      const session = rows[0];
      if (!session) throw new Error("Could not initialize title ingest session");
      await writeAudit({
        actorUserId: actor.userId,
        action: "title_ingest.session_started",
        entityType: "bridge_title_ingest_session",
        entityId: session.id,
        metadata: { titleId: title.id, ownerOrganizationId: title.ownerOrganizationId ?? null },
      }, tx);
      return {
        sessionId: session.id,
        status: "ACTIVE",
        startedAt: session.started_at instanceof Date
          ? session.started_at.toISOString()
          : String(session.started_at),
        resumed: false,
      };
    });
  });

export const getTitleIngestSession = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(input)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "title.read_own", "title.read_catalog")) {
      throw new Error("Not found");
    }
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      status: string;
      started_at: string | Date;
      completed_at: string | Date | null;
    }>`select id, status, started_at, completed_at
      from bridge_title_ingest_sessions
      where title_id = ${title.id} and status = 'ACTIVE'
      order by started_at desc limit 1`;
    const session = rows[0];
    return session ? {
      sessionId: session.id,
      status: session.status,
      startedAt: session.started_at instanceof Date ? session.started_at.toISOString() : String(session.started_at),
      completedAt: session.completed_at ? String(session.completed_at) : null,
    } : null;
  });
