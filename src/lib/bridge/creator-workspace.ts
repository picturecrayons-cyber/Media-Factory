import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { writeAudit } from "@/lib/bridge/audit";

const titleInput = z.object({
  id: z.string().min(8),
  name: z.string().trim().min(1).max(160).optional(),
  nameMl: z.string().trim().max(160).nullable().optional(),
  synopsis: z.string().trim().max(4000).optional(),
  language: z.string().trim().min(2).max(40).optional(),
  year: z.number().int().min(1895).max(2100).nullable().optional(),
  runtimeMinutes: z.number().int().min(1).max(600).nullable().optional(),
  credits: z.array(z.object({
    role: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(160),
  })).max(150).optional(),
}).refine((value) => Object.keys(value).some((key) => key !== "id"), {
  message: "Provide at least one metadata field to update.",
});

/**
 * Creator-only metadata mutation. It intentionally ignores internal-role
 * catalogue permissions: even a dual-role account can update only a title
 * owned by this authenticated Creator identity.
 */
export const updateCreatorOwnedTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(titleInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "independent_creator") throw new Error("Creator account required");

    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string;
        status: string;
      }>`select id,status from bridge_titles
        where id=${data.id}
          and owner_user_id=${actor.userId}
          and owner_account_type='independent_creator'
        for update`;
      const title = rows[0];
      if (!title) throw new Error("Not found");
      if (!["DRAFT", "UPLOADING", "PREPARING"].includes(title.status)) {
        throw new Error("Title metadata is locked after preparation");
      }

      await tx`update bridge_titles set
        name = coalesce(${data.name ?? null}, name),
        name_ml = case when ${data.nameMl === undefined} then name_ml else ${data.nameMl ?? null} end,
        synopsis = coalesce(${data.synopsis ?? null}, synopsis),
        language = coalesce(${data.language ?? null}, language),
        year = case when ${data.year === undefined} then year else ${data.year ?? null} end,
        runtime_minutes = case when ${data.runtimeMinutes === undefined} then runtime_minutes else ${data.runtimeMinutes ?? null} end,
        credits = case when ${data.credits === undefined} then credits else ${JSON.stringify(data.credits ?? [])}::jsonb end,
        updated_at = now()
        where id=${title.id}`;
      await writeAudit({
        actorUserId: actor.userId,
        action: "creator.title_metadata.update",
        entityType: "bridge_title",
        entityId: title.id,
        metadata: { fields: Object.keys(data).filter((key) => key !== "id") },
      }, tx);

      const updated = await tx<{
        id: string; name: string; name_ml: string | null; synopsis: string;
        language: string; year: number | null; runtime_minutes: number | null;
        credits: Array<{ role: string; name: string }>; status: string; updated_at: string | Date;
      }>`select id,name,name_ml,synopsis,language,year,runtime_minutes,credits,status,updated_at
        from bridge_titles where id=${title.id}`;
      return updated[0];
    });

    if (!result) throw new Error("Metadata update could not be confirmed");
    return {
      title: {
        id: result.id,
        name: result.name,
        nameMl: result.name_ml,
        synopsis: result.synopsis,
        language: result.language,
        year: result.year,
        runtimeMinutes: result.runtime_minutes,
        credits: result.credits ?? [],
        status: result.status,
        updatedAt: result.updated_at instanceof Date ? result.updated_at.toISOString() : String(result.updated_at),
      },
    };
  });

/** Creator asset inventory returns metadata only; never an OCI object key or signed URL. */
export const listCreatorOwnedAssets = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "independent_creator") throw new Error("Creator account required");
    const sql = await getSql();
    const titles = await sql<{ id: string }>`select id from bridge_titles
      where id=${data.titleId}
        and owner_user_id=${actor.userId}
        and owner_account_type='independent_creator'
      limit 1`;
    if (!titles[0]) throw new Error("Not found");
    const rows = await sql<{
      id: string; kind: string; content_type: string | null;
      byte_size: number | null; created_at: string | Date;
    }>`select id,kind,content_type,byte_size,created_at
      from bridge_assets where title_id=${data.titleId}
      order by created_at desc limit 500`;
    return {
      assets: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        contentType: row.content_type,
        byteSize: row.byte_size,
        verified: Number(row.byte_size ?? 0) > 0,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      })),
    };
  });


/** Creator preview/download authorization is owner-only even for dual-role accounts. */
export const requestCreatorAssetDownload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), assetId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "independent_creator") throw new Error("Creator account required");
    const sql = await getSql();
    const rows = await sql<{ id: string; kind: string; s3_key: string; byte_size: number | null }>\`select a.id,a.kind,a.s3_key,a.byte_size
      from bridge_assets a
      join bridge_titles t on t.id=a.title_id
      where a.id=\${data.assetId}
        and a.title_id=\${data.titleId}
        and t.owner_user_id=\${actor.userId}
        and t.owner_account_type='independent_creator'
        and a.byte_size>0
      limit 1\`;
    const asset = rows[0];
    if (!asset) throw new Error("Not found");
    const { downloadDecision } = await import("@/lib/bridge/delivery-policy");
    const decision = downloadDecision({
      kind: asset.kind,
      actorIsOwner: true,
      actorIsInternal: false,
      accountType: "independent_creator",
      hasLicenseEntitlement: false,
    });
    if (!decision.allow) throw new Error(decision.reason);
    const { signDownload } = await import("@/lib/bridge/oci-object-storage.server");
    const signed = await signDownload({ key: asset.s3_key });
    await writeAudit({
      actorUserId: actor.userId,
      action: "creator.asset.preview_signed",
      entityType: "bridge_asset",
      entityId: asset.id,
      metadata: { titleId: data.titleId, kind: asset.kind },
    });
    return signed;
  });
