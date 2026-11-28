import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

export const listUnclassifiedBridgeTitles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Forbidden");

    const sql = await getSql();
    const rows = await sql<{
      id: string;
      name: string;
      status: string;
      owner_account_type: string;
      record_classification: string | null;
      created_at: string | Date;
    }>`
      select t.id, t.name, t.status, t.owner_account_type,
        coalesce(
          to_jsonb(t)->'external_ids'->>'record_classification',
          to_jsonb(t)->>'record_classification'
        ) as record_classification,
        t.created_at
      from bridge_titles t
      where coalesce(to_jsonb(t)->>'archived_at', '') = ''
        and coalesce(to_jsonb(t)->>'merged_into_title_id', '') = ''
        and coalesce(
          to_jsonb(t)->'external_ids'->>'record_classification',
          to_jsonb(t)->>'record_classification',
          ''
        ) not in ('PRODUCTION', 'TEST')
      order by t.created_at asc
      limit 200
    `;
    return { titles: rows.map((row) => ({
      ...row,
      created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    })) };
  });

export const classifyBridgeTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8).max(128),
    classification: z.enum(["PRODUCTION", "TEST"]),
    reason: z.string().trim().min(5).max(500),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Forbidden");

    const sql = await getSql();
    const classified = await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; name: string }>`
        update bridge_titles
        set external_ids = coalesce(external_ids, '{}'::jsonb) ||
              jsonb_build_object('record_classification', ${data.classification}),
            updated_at = now()
        where id = ${data.titleId}
          and coalesce(to_jsonb(bridge_titles)->>'archived_at', '') = ''
          and coalesce(to_jsonb(bridge_titles)->>'merged_into_title_id', '') = ''
          and coalesce(
            to_jsonb(bridge_titles)->'external_ids'->>'record_classification',
            to_jsonb(bridge_titles)->>'record_classification',
            ''
          ) not in ('PRODUCTION', 'TEST')
          and (${data.classification} = 'TEST' or (
            coalesce(to_jsonb(bridge_titles)->>'submission_type', 'finished_film') = 'finished_film'
            and coalesce(to_jsonb(bridge_titles)->'external_ids'->>'test_only', 'false') <> 'true'
          ))
        returning id, name
      `;
      if (!rows[0]) throw new Error("Title not found, already classified, archived, or not eligible for Production classification");

      await writeAudit({
        actorUserId: actor.userId,
        action: "title.record_classified",
        entityType: "bridge_title",
        entityId: rows[0].id,
        metadata: { classification: data.classification, reason: data.reason },
      }, tx);
      return rows[0];
    });
    return { titleId: classified.id, titleName: classified.name, classification: data.classification };
  });
