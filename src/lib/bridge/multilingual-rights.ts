import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { assertBuyerPublishable } from "./buyer-visibility";

const languageRightInput = z.object({
  titleId: z.string().min(8),
  language: z.string().trim().min(2).max(40),
  rightType: z.enum(["ORIGINAL", "DUBBING", "SUBTITLING"]),
  territories: z.array(z.string().trim().min(1).max(80)).min(1).max(100),
  media: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
  windowStart: z.string().datetime().nullable().optional(),
  windowEnd: z.string().datetime().nullable().optional(),
  exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]),
  askingPricePaise: z.number().int().min(0).max(2_000_000_000),
  evidence: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
});

type LanguageRightRow = {
  id: string;
  title_id: string;
  language: string;
  right_type: string;
  territories: unknown;
  media: unknown;
  window_start: string | Date | null;
  window_end: string | Date | null;
  exclusivity: string;
  asking_price_paise: number;
  evidence: unknown;
  status: string;
};

function mapRight(r: LanguageRightRow) {
  return {
    id: r.id,
    titleId: r.title_id,
    language: r.language,
    rightType: r.right_type,
    territories: Array.isArray(r.territories) ? r.territories : [],
    media: Array.isArray(r.media) ? r.media : [],
    windowStart: r.window_start ? String(r.window_start) : null,
    windowEnd: r.window_end ? String(r.window_end) : null,
    exclusivity: r.exclusivity,
    askingPricePaise: Number(r.asking_price_paise ?? 0),
    evidence: Array.isArray(r.evidence) ? r.evidence : [],
    status: r.status,
  };
}

function overlaps(aStart: Date | null, aEnd: Date | null, bStart: Date | null, bEnd: Date | null) {
  const a0 = aStart?.getTime() ?? Number.NEGATIVE_INFINITY;
  const a1 = aEnd?.getTime() ?? Number.POSITIVE_INFINITY;
  const b0 = bStart?.getTime() ?? Number.NEGATIVE_INFINITY;
  const b1 = bEnd?.getTime() ?? Number.POSITIVE_INFINITY;
  return a0 < b1 && b0 < a1;
}

function setIncludes(granted: unknown, requested: string[]) {
  if (!Array.isArray(granted)) return false;
  const set = new Set(granted.map((v) => String(v).trim().toUpperCase()));
  return requested.every((v) => set.has(v.toUpperCase()) || set.has("ALL") || set.has("*") || set.has("WORLDWIDE"));
}

export const listLanguageRights = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    const sql = await getSql();
    const rows = await sql<LanguageRightRow>`
      select id, title_id, language, right_type, territories, media, window_start, window_end,
             exclusivity, asking_price_paise, evidence, status
      from bridge_language_rights
      where title_id = ${data.titleId}
      order by language, right_type
    `;
    return { rights: rows.map(mapRight) };
  });

export const createLanguageRight = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(languageRightInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.rights_review");
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");

    const start = data.windowStart ? new Date(data.windowStart) : null;
    const end = data.windowEnd ? new Date(data.windowEnd) : null;
    if (start && end && end <= start) throw new Error("Rights window end must be after start");

    const sql = await getSql();
    const id = crypto.randomUUID();
    await sql.transaction(async (tx) => {
      // Serialize all rights/package mutations for this title before conflict checks.
      const locked = await tx<{ id: string }>`select id from bridge_titles where id = ${data.titleId} for update`;
      if (!locked[0]) throw new Error("Title not found");

      const existing = await tx<LanguageRightRow>`
        select id, title_id, language, right_type, territories, media, window_start, window_end,
               exclusivity, asking_price_paise, evidence, status
        from bridge_language_rights
        where title_id = ${data.titleId} and status = 'VALID'
      `;
      const conflict = existing.find((r) => {
        if (r.language.trim().toUpperCase() !== data.language.trim().toUpperCase()) return false;
        if (r.right_type !== data.rightType) return false;
        if (r.exclusivity !== "EXCLUSIVE" && data.exclusivity !== "EXCLUSIVE") return false;
        const territoryOverlap = data.territories.some((t) => setIncludes(r.territories, [t]));
        const mediaOverlap = data.media.some((m) => setIncludes(r.media, [m]));
        return territoryOverlap && mediaOverlap && overlaps(
          r.window_start ? new Date(r.window_start) : null,
          r.window_end ? new Date(r.window_end) : null,
          start,
          end,
        );
      });
      if (conflict) throw new Error("RIGHTS_CONFLICT: an overlapping exclusive language right already exists");

      await tx`
        insert into bridge_language_rights (
          id, title_id, language, right_type, territories, media, window_start, window_end,
          exclusivity, asking_price_paise, evidence, status, created_by
        ) values (
          ${id}, ${data.titleId}, ${data.language.trim()}, ${data.rightType},
          ${JSON.stringify(data.territories)}, ${JSON.stringify(data.media)},
          ${start}, ${end}, ${data.exclusivity}, ${data.askingPricePaise},
          ${JSON.stringify(data.evidence)}, 'DRAFT', ${actor.userId}
        )
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "rights.language_created",
        entityType: "bridge_language_right",
        entityId: id,
        metadata: { titleId: data.titleId, language: data.language, rightType: data.rightType },
      }, tx);
    });
    return { right: { id } };
  });

export const createLicensePackage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    name: z.string().trim().min(3).max(160),
    languageRightIds: z.array(z.string().uuid()).min(1).max(20),
    territories: z.array(z.string().trim().min(1).max(80)).min(1).max(100),
    media: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
    windowStart: z.string().datetime().nullable().optional(),
    windowEnd: z.string().datetime().nullable().optional(),
    exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]),
    pricePaise: z.number().int().min(0).max(2_000_000_000),
    assetVersionIds: z.array(z.string().uuid()).max(100).default([]),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.license");
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");

    const start = data.windowStart ? new Date(data.windowStart) : null;
    const end = data.windowEnd ? new Date(data.windowEnd) : null;
    if (start && end && end <= start) throw new Error("Package window end must be after start");

    const sql = await getSql();
    const id = crypto.randomUUID();
    await sql.transaction(async (tx) => {
      // Lock the title to serialize rights validation with new rights and packages.
      const locked = await tx<{ id: string }>`select id from bridge_titles where id = ${data.titleId} for update`;
      if (!locked[0]) throw new Error("Title not found");
      const rights = await tx<LanguageRightRow>`
        select id, title_id, language, right_type, territories, media, window_start, window_end,
               exclusivity, asking_price_paise, evidence, status
        from bridge_language_rights
        where id = any(${data.languageRightIds}::uuid[]) and title_id = ${data.titleId}
        for update
      `;
      if (rights.length !== data.languageRightIds.length) throw new Error("Every selected language right must belong to this title");
      for (const r of rights) {
        if (r.status !== "VALID") throw new Error("Only VALID language rights can be packaged");
        if (!setIncludes(r.territories, data.territories)) throw new Error(`Rights do not cover territory for ${r.language}`);
        if (!setIncludes(r.media, data.media)) throw new Error(`Rights do not cover media for ${r.language}`);
        if (!overlaps(r.window_start ? new Date(r.window_start) : null, r.window_end ? new Date(r.window_end) : null, start, end)) {
          throw new Error(`Rights window does not cover package window for ${r.language}`);
        }
        if (r.exclusivity !== "EXCLUSIVE" && data.exclusivity === "EXCLUSIVE") {
          throw new Error(`Package exclusivity exceeds the licensed right for ${r.language}`);
        }
      }
      await tx`
        insert into bridge_license_packages (
          id, title_id, name, language_right_ids, territories, media, window_start, window_end,
          exclusivity, price_paise, status, delivery_status, asset_version_ids, created_by
        ) values (
          ${id}, ${data.titleId}, ${data.name}, ${JSON.stringify(data.languageRightIds)},
          ${JSON.stringify(data.territories)}, ${JSON.stringify(data.media)}, ${start}, ${end},
          ${data.exclusivity}, ${data.pricePaise}, 'READY', 'HOLD',
          ${JSON.stringify(data.assetVersionIds)}, ${actor.userId}
        )
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "licensing.language_package_created",
        entityType: "bridge_license_package",
        entityId: id,
        metadata: { titleId: data.titleId, languageRightIds: data.languageRightIds, pricePaise: data.pricePaise },
      }, tx);
    });
    return { packageId: id };
  });

export const listLicensePackages = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    if (!canReadTitle(actor, title)) {
      if (actor.accountType !== "buyer") throw new Error("Not found");
      await assertBuyerPublishable(title.id);
    }
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; name: string; language_right_ids: unknown; territories: unknown;
      media: unknown; window_start: string | Date | null; window_end: string | Date | null;
      exclusivity: string; price_paise: number; status: string; delivery_status: string;
    }>`
      select id, title_id, name, language_right_ids, territories, media, window_start, window_end,
             exclusivity, price_paise, status, delivery_status
      from bridge_license_packages
      where title_id = ${data.titleId}
      order by created_at desc
    `;
    const rightIds = [...new Set(rows.flatMap((r) => Array.isArray(r.language_right_ids) ? r.language_right_ids.map(String) : []))];
    const rightRows = rightIds.length ? await sql<{ id: string; language: string }>`
      select id, language from bridge_language_rights where id = any(${rightIds}::uuid[])
    ` : [];
    const languageById = new Map(rightRows.map((r) => [r.id, r.language]));
    return { packages: rows.map((r) => ({
      id: r.id, titleId: r.title_id, name: r.name,
      languageRightIds: Array.isArray(r.language_right_ids) ? r.language_right_ids : [],
      languages: (Array.isArray(r.language_right_ids) ? r.language_right_ids.map(String) : []).map((id) => languageById.get(id)).filter(Boolean),
      territories: Array.isArray(r.territories) ? r.territories : [],
      media: Array.isArray(r.media) ? r.media : [],
      windowStart: r.window_start ? String(r.window_start) : null,
      windowEnd: r.window_end ? String(r.window_end) : null,
      exclusivity: r.exclusivity, pricePaise: Number(r.price_paise ?? 0),
      status: r.status, deliveryStatus: r.delivery_status,
    })) };
  });


export const authorizeLanguagePackage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ packageId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.deliver");
    const sql = await getSql();
    const authorizedAssets = await sql.transaction(async (tx) => {
      const packages = await tx<{
        id: string; title_id: string; language_right_ids: unknown; status: string;
      }>`
        select id, title_id, language_right_ids, status
        from bridge_license_packages where id = ${data.packageId}::uuid
        for update
      `;
      const pkg = packages[0];
      if (!pkg || pkg.status !== "LICENSED") throw new Error("Only paid language packages can be authorized");

      // Recheck Bridge rights and passed media while holding the title lock.
      const lockedTitle = await tx<{ id: string }>`select id from bridge_titles where id = ${pkg.title_id} for update`;
      if (!lockedTitle[0]) throw new Error("Title not found");
      const rightIds = Array.isArray(pkg.language_right_ids) ? pkg.language_right_ids.map(String) : [];
      if (!rightIds.length) throw new Error("Package has no language rights");
      const rights = await tx<{ id: string; language: string; right_type: string; status: string }>`
        select id, language, right_type, status
        from bridge_language_rights
        where id = any(${rightIds}::uuid[]) and title_id = ${pkg.title_id}
        for update
      `;
      if (rights.length !== rightIds.length || rights.some((r) => r.status !== "VALID")) {
        throw new Error("Package contains invalid language rights");
      }
      const assets = await tx<{
        id: string; asset_group: string; language: string | null; processing_state: string;
      }>`
        select id, asset_group, language, processing_state
        from bridge_asset_versions
        where title_id = ${pkg.title_id} and processing_state = 'PASSED'
      `;
      const master = assets.find((asset) => asset.asset_group === "VIDEO");
      if (!master) throw new Error("LOOP_DELIVERY_HOLD: a passed video master is required");
      const selectedAssetIds = [master.id];
      for (const right of rights) {
        const group = right.right_type === "SUBTITLING" ? "SUBTITLE" : right.right_type === "DUBBING" ? "AUDIO" : "VIDEO";
        const match = assets.find((asset) => asset.asset_group === group && asset.language?.trim().toUpperCase() === right.language.trim().toUpperCase());
        if (!match) throw new Error("LOOP_DELIVERY_HOLD: passed " + right.right_type.toLowerCase() + " asset missing for " + right.language);
        selectedAssetIds.push(match.id);
      }
      const uniqueAssetIds = [...new Set(selectedAssetIds)];
      const updated = await tx<{ id: string }>`
        update bridge_license_packages
        set delivery_status = 'AUTHORIZED',
            asset_version_ids = ${JSON.stringify(uniqueAssetIds)},
            updated_at = now()
        where id = ${pkg.id} and status = 'LICENSED' and delivery_status <> 'AUTHORIZED'
        returning id
      `;
      if (!updated[0]) throw new Error("Package authorization is already complete or its status changed.");
      await writeAudit({
        actorUserId: actor.userId,
        action: "delivery.language_package_authorized",
        entityType: "bridge_license_package",
        entityId: pkg.id,
        metadata: { titleId: pkg.title_id, assetVersionIds: uniqueAssetIds, destination: "CRAYONS_LOOP" },
      }, tx);
      return { packageId: pkg.id, titleId: pkg.title_id, assetVersionIds: uniqueAssetIds };
    });
    return { ...authorizedAssets, deliveryStatus: "AUTHORIZED" };
  });
    return { packageId: pkg.id, titleId: pkg.title_id, deliveryStatus: "AUTHORIZED", assetVersionIds: [...new Set(selectedAssetIds)] };
  });


/** Legal review is a separate decision; creating a right never validates it. */
export const approveLanguageRight = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ rightId: z.string().uuid(), evidenceNote: z.string().trim().min(8).max(1000) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.rights_review");
    const sql = await getSql();
    const rows = await sql<{ id: string; title_id: string; status: string; created_by: string }>`
      select id, title_id, status, created_by
      from bridge_language_rights
      where id = ${data.rightId}::uuid
      limit 1
    `;
    const right = rows[0];
    if (!right || right.status !== "DRAFT") throw new Error("Only a draft language right can be reviewed");
    if (right.created_by === actor.userId && actor.internalRole !== "super_admin") {
      throw new Error("A language-right submission must be reviewed by a different authorized person");
    }
    const title = await loadTitle(right.title_id);
    if (!title || (!canReadTitle(actor, title) && actor.internalRole !== "super_admin")) {
      throw new Error("Not found");
    }
    await sql.transaction(async (tx) => {
      const updated = await tx<{ id: string }>`
        update bridge_language_rights set status = 'VALID', updated_at = now()
        where id = ${data.rightId}::uuid and status = 'DRAFT'
        returning id
      `;
      if (!updated[0]) throw new Error("Language right was already reviewed or changed.");
      await writeAudit({
        actorUserId: actor.userId,
        action: "rights.language_validated",
        entityType: "bridge_language_right",
        entityId: data.rightId,
        metadata: { titleId: right.title_id, evidenceNote: data.evidenceNote, submittedBy: right.created_by },
      }, tx);
    });
    return { rightId: data.rightId, status: "VALID" as const };
  });
