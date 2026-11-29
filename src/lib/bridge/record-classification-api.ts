import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

const classificationSchema = z.object({
  titleId: z.string().min(8).max(160),
  classification: z.enum(["PRODUCTION", "TEST", "LEGACY", "UNCLASSIFIED"]),
  reason: z.string().trim().min(8).max(1000),
});

/**
 * Internal-admin-only classification. No owner-facing role can classify records.
 * Every change is audited; this operation never deletes or rewrites title metadata.
 */
export const classifyBridgeTitleRecord = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(classificationSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "admin" && actor.internalRole !== "super_admin") {
      throw new Error("Only an authorized Internal Admin can classify Bridge records");
    }
    assertPermission(actor, "title.classify_record");

    const sql = await getSql();
    const schema = await sql<{ exists: boolean }>`
      select exists (
        select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'bridge_titles'
          and column_name = 'record_classification'
      ) as exists
    `;
    if (!schema[0]?.exists) {
      throw new Error("Record classification migration is not installed in this environment");
    }

    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; name: string; record_classification: string }>`
        select id, name, record_classification
        from bridge_titles
        where id = ${data.titleId}
        limit 1
        for update
      `;
      const current = rows[0];
      if (!current) throw new Error("Bridge title was not found");

      if (current.record_classification !== data.classification) {
        await tx`
          update bridge_titles
          set record_classification = ${data.classification}, updated_at = now()
          where id = ${data.titleId}
        `;
        await writeAudit({
          actorUserId: actor.userId,
          action: "title.record_classification_changed",
          entityType: "bridge_title",
          entityId: data.titleId,
          metadata: {
            previousClassification: current.record_classification,
            classification: data.classification,
            reason: data.reason,
          },
        }, tx);
      }

      return {
        titleId: current.id,
        titleName: current.name,
        previousClassification: current.record_classification,
        classification: data.classification,
        changed: current.record_classification !== data.classification,
      };
    });
  });
