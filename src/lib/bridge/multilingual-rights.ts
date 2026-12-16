import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canReadTitle, hasPermission } from "./rbac";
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
  legal_review_status?: string | null;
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
    legalReviewStatus: r.legal_review_status ?? null,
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
    if (actor.accountType === "studio" && !hasPermission(actor, "studio.licensing.read")) throw new Error("Not found");
    if (
      actor.accountType !== "studio" &&
      !["title.license", "title.rights_review", "title.legal_final_approve"].some((permission) =>
        hasPermission(actor, permission as Parameters<typeof hasPermission>[1]),
      )
    ) throw new Error("Not found");
    const sql = await getSql();
    const rows = await sql<LanguageRightRow>`
      select lr.id, lr.title_id, lr.language, lr.right_type, lr.territories, lr.media, lr.window_start, lr.window_end,
             lr.exclusivity, lr.asking_price_paise, lr.evidence, lr.status,
             (select lc.status from bridge_legal_cases lc
               where lc.title_id = lr.title_id
                 and lc.status in ('IN_REVIEW','ACTION_REQUIRED','APPROVED','REJECTED')
                 and lc.evidence @> jsonb_build_array(jsonb_build_object('languageRightId', lr.id))
               order by lc.created_at desc limit 1) as legal_review_status
      from bridge_language_rights lr
      where lr.title_id = ${data.titleId}
      order by lr.language, lr.right_type
    `;
    return { rights: rows.map(mapRight) };
  });

export const createLanguageRight = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(languageRightInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType === "studio") assertPermission(actor, "studio.licensing.manage");
    else assertPermission(actor, "title.license");
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");

    const start = data.windowStart ? new Date(data.windowStart) : null;
    const end = data.windowEnd ? new Date(data.windowEnd) : null;
    if (start && end && end <= start) throw new Error("Rights window end must be after start");

    const sql = await getSql();
    const existing = await sql<LanguageRightRow>`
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

    const id = crypto.randomUUID();
    await sql`
      insert into bridge_language_rights (
        id, title_id, language, right_type, territories, media, window_start, window_end,
        exclusivity, asking_price_paise, evidence, status, created_by
      ) values (
        ${id}, ${data.titleId}, ${data.language.trim()}, ${data.rightType},
        ${JSON.stringify(data.territories)}, ${JSON.stringify(data.media)},
        ${start}, ${end}, ${data.exclusivity}, ${data.askingPricePaise},
        ${JSON.stringify(data.evidence)}, ${"DRAFT"}, ${actor.userId}
      )
    `;
    await writeAudit({
      actorUserId: actor.userId,
      action: "rights.language_created",
      entityType: "bridge_language_right",
      entityId: id,
      metadata: { titleId: data.titleId, language: data.language, rightType: data.rightType },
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
    const rights = await sql<LanguageRightRow>`
      select id, title_id, language, right_type, territories, media, window_start, window_end,
             exclusivity, asking_price_paise, evidence, status
      from bridge_language_rights
      where id = any(${data.languageRightIds}::uuid[]) and title_id = ${data.titleId}
    `;
    if (rights.length !== data.languageRightIds.length) throw new Error("Every selected language right must belong to this title");
    for (const r of rights) {
      if (r.status !== "VALID") throw new Error("Only VALID language rights can be packaged");
      if (!setIncludes(r.territories, data.territories)) throw new Error(`Rights do not cover territory for ${r.language}`);
      if (!setIncludes(r.media, data.media)) throw new Error(`Rights do not cover media for ${r.language}`);
      if (!overlaps(r.window_start ? new Date(r.window_start) : null, r.window_end ? new Date(r.window_end) : null, start, end)) {
        throw new Error(`Rights window does not cover package window for ${r.language}`);
      }
      if (r.exclusivity === "EXCLUSIVE" && data.exclusivity === "NON_EXCLUSIVE") continue;
      if (r.exclusivity !== data.exclusivity && data.exclusivity === "EXCLUSIVE") {
        throw new Error(`Package exclusivity exceeds the licensed right for ${r.language}`);
      }
    }

    const id = crypto.randomUUID();
    await sql`
      insert into bridge_license_packages (
        id, title_id, name, language_right_ids, territories, media, window_start, window_end,
        exclusivity, price_paise, status, delivery_status, asset_version_ids, created_by
      ) values (
        ${id}, ${data.titleId}, ${data.name}, ${JSON.stringify(data.languageRightIds)},
        ${JSON.stringify(data.territories)}, ${JSON.stringify(data.media)}, ${start}, ${end},
        ${data.exclusivity}, ${data.pricePaise}, ${"READY"}, ${"HOLD"},
        ${JSON.stringify(data.assetVersionIds)}, ${actor.userId}
      )
    `;
    await writeAudit({
      actorUserId: actor.userId,
      action: "licensing.language_package_created",
      entityType: "bridge_license_package",
      entityId: id,
      metadata: { titleId: data.titleId, languageRightIds: data.languageRightIds, pricePaise: data.pricePaise },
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
    if (actor.accountType === "studio" && !hasPermission(actor, "studio.licensing.read")) throw new Error("Not found");
    if (
      actor.accountType !== "studio" && actor.accountType !== "buyer" &&
      !["title.license", "title.rights_review", "title.legal_final_approve"].some((permission) => hasPermission(actor, permission as Parameters<typeof hasPermission>[1]))
    ) throw new Error("Not found");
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
    const packages = await sql<{
      id: string; title_id: string; language_right_ids: unknown; status: string;
    }>`
      select id, title_id, language_right_ids, status
      from bridge_license_packages where id = ${data.packageId} limit 1
    `;
    const pkg = packages[0];
    if (!pkg || pkg.status !== "LICENSED") throw new Error("Only paid language packages can be authorized");
    const title = await loadTitle(pkg.title_id);
    if (!title) throw new Error("Title not found");

    const rightIds = Array.isArray(pkg.language_right_ids) ? pkg.language_right_ids.map(String) : [];
    if (!rightIds.length) throw new Error("Package has no language rights");
    const rights = await sql<{ id: string; language: string; right_type: string; status: string }>`
      select id, language, right_type, status
      from bridge_language_rights
      where id = any(${rightIds}::uuid[]) and title_id = ${pkg.title_id}
    `;
    if (rights.length !== rightIds.length || rights.some((r) => r.status !== "VALID")) {
      throw new Error("Package contains invalid language rights");
    }

    const assets = await sql<{
      id: string; asset_group: string; language: string | null; processing_state: string;
    }>`
      select id, asset_group, language, processing_state
      from bridge_asset_versions
      where title_id = ${pkg.title_id} and processing_state = 'PASSED'
    `;
    const master = assets.find((a) => a.asset_group === "VIDEO");
    if (!master) throw new Error("LOOP_DELIVERY_HOLD: a passed video master is required");
    const selectedAssetIds = [master.id];

    for (const right of rights) {
      const group = right.right_type === "SUBTITLING" ? "SUBTITLE" : right.right_type === "DUBBING" ? "AUDIO" : "VIDEO";
      const match = assets.find((a) => a.asset_group === group && a.language?.trim().toUpperCase() === right.language.trim().toUpperCase());
      if (!match) throw new Error("LOOP_DELIVERY_HOLD: passed " + right.right_type.toLowerCase() + " asset missing for " + right.language);
      selectedAssetIds.push(match.id);
    }

    await sql`
      update bridge_license_packages
      set delivery_status = 'AUTHORIZED',
          asset_version_ids = ${JSON.stringify([...new Set(selectedAssetIds)])},
          updated_at = now()
      where id = ${pkg.id}
    `;
    await writeAudit({
      actorUserId: actor.userId,
      action: "delivery.language_package_authorized",
      entityType: "bridge_license_package",
      entityId: pkg.id,
      metadata: { titleId: pkg.title_id, assetVersionIds: [...new Set(selectedAssetIds)], destination: "CRAYONS_LOOP" },
    });
    return { packageId: pkg.id, titleId: pkg.title_id, deliveryStatus: "AUTHORIZED", assetVersionIds: [...new Set(selectedAssetIds)] };
  });


/** Legal review is a separate decision; creating a right never validates it. */
export const approveLanguageRight = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    rightId: z.string().uuid(),
    decision: z.enum(["FINDING", "APPROVE", "REJECT"]),
    evidenceNote: z.string().trim().min(8).max(1000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; title_id: string; status: string; created_by: string;
        language: string; right_type: string; territories: unknown; media: unknown;
        window_start: string | Date | null; window_end: string | Date | null;
        exclusivity: string; asking_price_paise: number; evidence: unknown;
      }>`
        select id, title_id, status, created_by, language, right_type, territories, media,
          window_start, window_end, exclusivity, asking_price_paise, evidence
        from bridge_language_rights
        where id = ${data.rightId}::uuid
        for update
      `;
      const right = rows[0];
      if (!right || right.status !== "DRAFT") throw new Error("Only a draft language right can be reviewed");
      const title = await loadTitle(right.title_id);
      if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
      const snapshot = {
        language: right.language,
        rightType: right.right_type,
        territories: right.territories,
        media: right.media,
        windowStart: right.window_start,
        windowEnd: right.window_end,
        exclusivity: right.exclusivity,
        askingPricePaise: right.asking_price_paise,
        evidence: right.evidence,
      };

      if (data.decision === "FINDING") {
        assertPermission(actor, "title.rights_review");
        if (right.created_by === actor.userId) throw new Error("Legal Reviewer cannot record findings on a language right they authored");
        await tx`
          insert into bridge_legal_cases (title_id, status, evidence, reviewed_by, reviewed_at)
          values (${right.title_id}, 'IN_REVIEW',
            ${JSON.stringify([{ languageRightId: right.id, languageRightSnapshot: snapshot, note: data.evidenceNote, findingOnly: true }])}::jsonb,
            ${actor.userId}, now())
        `;
        await writeAudit({
          actorUserId: actor.userId,
          action: "rights.language_finding_recorded",
          entityType: "bridge_language_right",
          entityId: right.id,
          metadata: { titleId: right.title_id, submittedBy: right.created_by },
        }, tx);
        return { rightId: right.id, status: "IN_REVIEW" as const };
      }

      assertPermission(actor, "title.legal_final_approve");
      const findings = await tx<{ id: string; reviewed_by: string }>`
        select id, reviewed_by from bridge_legal_cases
        where title_id = ${right.title_id}
          and status in ('IN_REVIEW', 'ACTION_REQUIRED')
          and evidence @> ${JSON.stringify([{ languageRightId: right.id, languageRightSnapshot: snapshot }])}::jsonb
          and reviewed_by <> ${actor.userId}
          and reviewed_by <> ${right.created_by}
        order by created_at desc limit 1
        for update
      `;
      const finding = findings[0];
      if (!finding) throw new Error("Independent Legal Reviewer findings for the current language-right evidence are required");
      const updated = await tx<{ id: string }>`
        update bridge_language_rights
        set status = ${data.decision === "APPROVE" ? "VALID" : "REVOKED"}, updated_at = now()
        where id = ${right.id}::uuid and status = 'DRAFT'
        returning id
      `;
      if (!updated[0]) throw new Error("Language right changed during final approval");
      await tx`
        insert into bridge_legal_cases (title_id, status, evidence, reviewed_by, reviewed_at)
        values (${right.title_id}, ${data.decision === "APPROVE" ? "APPROVED" : "REJECTED"},
          ${JSON.stringify([{ languageRightId: right.id, findingCaseId: finding.id, finalNote: data.evidenceNote }])}::jsonb,
          ${actor.userId}, now())
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: data.decision === "APPROVE" ? "rights.language_final_approved" : "rights.language_final_rejected",
        entityType: "bridge_language_right",
        entityId: right.id,
        metadata: { titleId: right.title_id, findingCaseId: finding.id },
      }, tx);
      return { rightId: right.id, status: data.decision === "APPROVE" ? "VALID" as const : "REVOKED" as const };
    });
  });
