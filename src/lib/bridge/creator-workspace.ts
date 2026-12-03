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
    const rows = await sql<{ id: string; kind: string; s3_key: string; byte_size: number | null }>`select a.id,a.kind,a.s3_key,a.byte_size
      from bridge_assets a
      join bridge_titles t on t.id=a.title_id
      where a.id=${data.assetId}
        and a.title_id=${data.titleId}
        and t.owner_user_id=${actor.userId}
        and t.owner_account_type='independent_creator'
        and a.byte_size>0
      limit 1`;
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


const creatorRightsInput = z.object({
  titleId: z.string().min(8),
  territories: z.array(z.string().trim().min(2).max(80)).min(1).max(250),
  languages: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
  media: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
  exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]),
  ownershipReference: z.string().trim().min(8).max(500),
  agreementReference: z.string().trim().min(8).max(500),
  rightsOwnerSharePct: z.number().int().min(0).max(100),
  distributorSharePct: z.number().int().min(0).max(100),
}).superRefine((value, ctx) => {
  if (new Date(value.windowEnd) <= new Date(value.windowStart)) {
    ctx.addIssue({ code: "custom", path: ["windowEnd"], message: "Rights end date must follow start date." });
  }
  if (value.rightsOwnerSharePct + value.distributorSharePct !== 100) {
    ctx.addIssue({ code: "custom", path: ["distributorSharePct"], message: "Commercial shares must total 100%." });
  }
});

/** Creator submits a draft rights package. This never approves rights or changes title lifecycle. */
export const submitCreatorRightsPackage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(creatorRightsInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "independent_creator") throw new Error("Creator account required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const titles = await tx<{ id: string }>`select id from bridge_titles
        where id=${data.titleId}
          and owner_user_id=${actor.userId}
          and owner_account_type='independent_creator'
          and status in ('DRAFT','UPLOADING','PREPARING','RIGHTS_REVIEW')
        for update`;
      if (!titles[0]) throw new Error("Not found or rights submission is closed");
      const evidence = [{
        type: "OWNER_SUBMITTED_REFERENCE",
        ownershipReference: data.ownershipReference,
        agreementReference: data.agreementReference,
        commercialTerms: {
          rightsOwnerSharePct: data.rightsOwnerSharePct,
          distributorSharePct: data.distributorSharePct,
        },
        submittedBy: actor.userId,
      }];
      const grants = await tx<{ id: string }>`insert into bridge_rights_grants
        (title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
        values (
          ${data.titleId},'DISTRIBUTION',${JSON.stringify(data.territories)}::jsonb,
          ${JSON.stringify(data.languages)}::jsonb,${JSON.stringify(data.media)}::jsonb,
          ${data.windowStart},${data.windowEnd},${data.exclusivity},
          ${JSON.stringify(evidence)}::jsonb,'DRAFT',${actor.userId}
        ) returning id`;
      await writeAudit({
        actorUserId: actor.userId,
        action: "creator.rights_package.submit",
        entityType: "bridge_title",
        entityId: data.titleId,
        metadata: { grantId: grants[0].id, status: "DRAFT" },
      }, tx);
      return { grantId: grants[0].id, status: "DRAFT" as const };
    });
  });

/** Owner-visible scope/status only; internal Legal evidence and reviewer notes are never returned. */
export const listCreatorRightsPackages = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "independent_creator") throw new Error("Creator account required");
    const sql = await getSql();
    const owned = await sql<{ id: string }>`select id from bridge_titles
      where id=${data.titleId} and owner_user_id=${actor.userId}
        and owner_account_type='independent_creator' limit 1`;
    if (!owned[0]) throw new Error("Not found");
    const rows = await sql<{
      id: string; status: string; territories: string[]; languages: string[];
      media: string[]; window_start: string | Date; window_end: string | Date;
      exclusivity: string; created_at: string | Date;
    }>`select id,status,territories,languages,media,window_start,window_end,exclusivity,created_at
      from bridge_rights_grants where title_id=${data.titleId}
        and created_by=${actor.userId} order by created_at desc limit 100`;
    return { packages: rows.map((row) => ({
      id: row.id,
      status: row.status,
      territories: row.territories ?? [],
      languages: row.languages ?? [],
      media: row.media ?? [],
      windowStart: row.window_start instanceof Date ? row.window_start.toISOString() : String(row.window_start),
      windowEnd: row.window_end instanceof Date ? row.window_end.toISOString() : String(row.window_end),
      exclusivity: row.exclusivity,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    })) };
  });
