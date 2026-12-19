import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { canAccessMediaStorageWorkspace } from "./rbac";
import { requireVerifiedActor } from "./session";

/**
 * Lists verified Bridge asset metadata visible to the current Creator or Studio.
 * Never returns storage keys, bucket names, signed URLs, or raw OCI object data.
 */
export const listMediaStorageAssets = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessMediaStorageWorkspace(actor)) throw new Error("Forbidden");

    const sql = await getSql();
    const rows = actor.accountType === "studio" && actor.organizationId
      ? await sql<{
          id: string;
          title_id: string;
          title_name: string;
          kind: string;
          content_type: string | null;
          byte_size: number;
          created_at: string | Date;
        }>`
          select a.id, a.title_id, t.name as title_name, a.kind,
                 a.content_type, a.byte_size, a.created_at
          from bridge_assets a
          join bridge_titles t on t.id = a.title_id
          where a.byte_size > 0
            and (
              t.owner_user_id = ${actor.userId}
              or (
                t.owner_account_type = 'studio'
                and t.owner_organization_id = ${actor.organizationId}
                and exists (
                  select 1 from bridge_organization_memberships m
                  where m.organization_id = ${actor.organizationId}
                    and m.user_id = ${actor.userId}
                    and m.status = 'active'
                )
              )
            )
          order by a.created_at desc
          limit 500
        `
      : await sql<{
          id: string;
          title_id: string;
          title_name: string;
          kind: string;
          content_type: string | null;
          byte_size: number;
          created_at: string | Date;
        }>`
          select a.id, a.title_id, t.name as title_name, a.kind,
                 a.content_type, a.byte_size, a.created_at
          from bridge_assets a
          join bridge_titles t on t.id = a.title_id
          where a.byte_size > 0
            and t.owner_user_id = ${actor.userId}
          order by a.created_at desc
          limit 500
        `;

    return {
      assets: rows.map((row) => ({
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        kind: row.kind,
        contentType: row.content_type,
        byteSize: Number(row.byte_size),
        verified: true,
        createdAt: row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
      })),
    };
  });
