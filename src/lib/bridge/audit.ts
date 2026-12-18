import { createServerOnlyFn } from "@tanstack/react-start";
import type { Sql } from "@/lib/db";
const getServerSql = createServerOnlyFn(async () => (await import("@/lib/db")).getSql());

export const writeAudit = createServerOnlyFn(async function writeAudit(
  opts: {
    actorUserId: string;
    action: string;
    entityType: string;
    entityId?: string | null;
    metadata?: Record<string, unknown>;
  },
  transaction?: Sql,
) {
  const sql = transaction ?? (await getServerSql());
  await sql`
    insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    values (
      ${opts.actorUserId},
      ${opts.action},
      ${opts.entityType},
      ${opts.entityId ?? null},
      ${JSON.stringify(opts.metadata ?? {})}
    )
  `;
});
