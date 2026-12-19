/**
 * Story/Concept review -> private Buyer mapping (Abijith, 2026-12-19).
 * Flow: creator submits (₹999) -> Super Admin reviews -> Shortlist /
 * Reject / Request more info -> Map to Buyers (selected or all approved
 * buyer accounts, format tags series/film/documentary) -> buyer expresses
 * interest -> Super Admin + creator notified. Concept text is private to
 * mapped buyers only; submission transfers no rights (see RIGHTS_NOTE).
 * Fail-closed before migration 20261219150000 is applied.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import {
  CONCEPT_FORMATS,
  RIGHTS_NOTE,
  buyerConceptView,
  canMapToBuyers,
  creatorStatusLabel,
  decisionToStatus,
} from "./story-buyer-mapping-logic";

type Sql = Awaited<ReturnType<typeof getSql>>;

function requireSuperAdmin(actor: { internalRole?: string | null }) {
  if (actor.internalRole !== "super_admin") throw new Error("Forbidden");
}
function migrationReady(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  if (/bridge_story_concept_buyer_|review_note|info_requested_at|creator_name_consent|does not exist|undefined_table|undefined_column/i.test(msg)) {
    throw new Error("Buyer mapping is not enabled yet. Apply migration 20261219150000_bridge_story_concept_buyer_mapping.sql, then retry.");
  }
  throw err instanceof Error ? err : new Error(msg);
}
async function notify(sql: Sql, key: string, userId: string, title: string, message: string, path: string, conceptId: string) {
  await sql`
    insert into bridge_notifications (event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
    values (${key}, ${userId}, ${"story_concept"}, ${title}, ${message}, ${path}, ${"bridge_story_concept_submission"}, ${conceptId})
    on conflict (event_key) do nothing
  `.catch(() => undefined);
}
async function conceptWithOwner(sql: Sql, id: string) {
  const rows = await sql<{ id: string; title_id: string; curation_status: string; title_name: string; owner_user_id: string }>`
    select c.id, c.title_id, c.curation_status, t.name as title_name, t.owner_user_id
    from bridge_story_concept_submissions c join bridge_titles t on t.id = c.title_id
    where c.id = ${id} limit 1`;
  if (!rows[0]) throw new Error("Not found");
  return rows[0];
}

/** Buyer accounts Super Admin can map to: buyer type + email verified.
 *  When channel-access approvals exist (channels flow), only approved
 *  buyers are offered; before that table exists, verified buyer accounts. */
export const listMappableBuyers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const approved = await sql<{ user_id: string; display_name: string | null; organization_name: string | null }>`
      select p.user_id, p.display_name, p.organization_name
      from bridge_profiles p
      join bridge_channel_access a on a.user_id = p.user_id and a.channel = 'buyer' and a.status = 'approved'
      where p.account_type = 'buyer' order by p.display_name limit 200
    `.catch(() => null);
    if (approved) return { buyers: approved.map((b) => ({ userId: b.user_id, name: b.organization_name || b.display_name || "Buyer" })), source: "channel_access" as const };
    const rows = await sql<{ user_id: string; display_name: string | null; organization_name: string | null }>`
      select user_id, display_name, organization_name from bridge_profiles
      where account_type = 'buyer' and email_verified = true order by display_name limit 200`;
    return { buyers: rows.map((b) => ({ userId: b.user_id, name: b.organization_name || b.display_name || "Buyer" })), source: "verified_buyers" as const };
  });

export const reviewStoryConcept = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    id: z.string().uuid(),
    decision: z.enum(["shortlist", "reject", "request_info"]),
    note: z.string().max(2000).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    if (data.decision !== "shortlist" && !(data.note ?? "").trim()) {
      throw new Error("A reason is required so the creator knows what happens next.");
    }
    const sql = await getSql();
    try {
      const concept = await conceptWithOwner(sql, data.id);
      const status = decisionToStatus(data.decision);
      await sql`
        update bridge_story_concept_submissions
        set curation_status = ${status}, review_note = ${data.note ?? null},
            info_requested_at = case when ${data.decision} = 'request_info' then now() else info_requested_at end,
            updated_at = now()
        where id = ${data.id}`;
      await writeAudit({ actorUserId: actor.userId, action: `story_concept.review_${data.decision}`, entityType: "bridge_story_concept_submission", entityId: data.id, metadata: { from: concept.curation_status, status } }).catch(() => undefined);
      const label = data.decision === "shortlist" ? "shortlisted" : data.decision === "reject" ? "not taken forward" : "needs more info";
      await notify(sql, `story-review:${data.id}:${data.decision}:${Date.now()}`, concept.owner_user_id,
        `Story / Concept ${label}`,
        `"${concept.title_name}" was ${label}.${data.note ? ` ${data.note}` : ""}`,
        "/creator", data.id);
      return { ok: true, status };
    } catch (err) { migrationReady(err); }
  });

export const mapConceptToBuyers = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    id: z.string().uuid(),
    buyerUserIds: z.array(z.string().min(1)).max(200).default([]),
    allApproved: z.boolean().default(false),
    formatTags: z.array(z.enum(CONCEPT_FORMATS)).min(1),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    try {
      const concept = await conceptWithOwner(sql, data.id);
      if (!canMapToBuyers(concept.curation_status)) {
        throw new Error("Shortlist the concept before mapping it to buyers.");
      }
      let buyerIds = data.buyerUserIds;
      if (data.allApproved) {
        const { buyers } = await listMappableBuyers();
        buyerIds = buyers.map((b) => b.userId);
      }
      // Re-verify every target really is a buyer account.
      const valid = buyerIds.length
        ? await sql<{ user_id: string }>`select user_id from bridge_profiles where account_type = 'buyer' and user_id = any(${buyerIds})`
        : [];
      const targets = valid.map((v) => v.user_id);
      if (!targets.length) throw new Error("No approved buyer accounts to map to yet.");
      for (const buyerId of targets) {
        await sql`
          insert into bridge_story_concept_buyer_mappings (concept_id, buyer_user_id, format_tags, mapped_by)
          values (${data.id}, ${buyerId}, ${data.formatTags}, ${actor.userId})
          on conflict (concept_id, buyer_user_id) do update
            set status = 'active', format_tags = excluded.format_tags, mapped_by = excluded.mapped_by, revoked_at = null`;
        await notify(sql, `story-mapped:${data.id}:${buyerId}`, buyerId,
          "Original concept mapped for you",
          `A shortlisted original concept is available in your buyer dashboard for series / film / documentary consideration.`,
          "/buyer", data.id);
      }
      await sql`update bridge_story_concept_submissions
        set curation_status = 'INTRODUCED_TO_BUYERS',
            introduced_to_buyers_at = coalesce(introduced_to_buyers_at, now()), updated_at = now()
        where id = ${data.id}`;
      await writeAudit({ actorUserId: actor.userId, action: "story_concept.mapped_to_buyers", entityType: "bridge_story_concept_submission", entityId: data.id, metadata: { buyers: targets.length, formatTags: data.formatTags } }).catch(() => undefined);
      await notify(sql, `story-mapped-creator:${data.id}:${Date.now()}`, concept.owner_user_id,
        "Your concept was mapped to buyers",
        `"${concept.title_name}" is now privately mapped to ${targets.length} buyer account(s). ${RIGHTS_NOTE}`,
        "/creator", data.id);
      return { ok: true, mapped: targets.length };
    } catch (err) { migrationReady(err); }
  });

export const unmapConceptFromBuyer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), buyerUserId: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    try {
      await sql`update bridge_story_concept_buyer_mappings
        set status = 'revoked', revoked_at = now()
        where concept_id = ${data.id} and buyer_user_id = ${data.buyerUserId}`;
      await writeAudit({ actorUserId: actor.userId, action: "story_concept.unmapped_from_buyer", entityType: "bridge_story_concept_submission", entityId: data.id, metadata: { buyerUserId: data.buyerUserId } }).catch(() => undefined);
      return { ok: true };
    } catch (err) { migrationReady(err); }
  });

/** Buyer-private list. Only concepts actively mapped to this buyer. */
export const listMappedConceptsForBuyer = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "buyer") throw new Error("Forbidden");
    const sql = await getSql();
    try {
      const rows = await sql<{
        id: string; title_name: string; logline: string | null; synopsis: string | null;
        genre: string[] | null; language: string | null; format_tags: string[];
        creator_name: string | null; creator_name_consent: boolean; interested: boolean;
      }>`
        select c.id, t.name as title_name, c.logline, c.synopsis, c.genre, t.language,
          m.format_tags, p.display_name as creator_name, c.creator_name_consent,
          exists(select 1 from bridge_buyer_interest i
                 where i.concept_submission_id = c.id and i.buyer_user_id = ${actor.userId}
                   and i.interest_level = 'INTERESTED') as interested
        from bridge_story_concept_buyer_mappings m
        join bridge_story_concept_submissions c on c.id = m.concept_id
        join bridge_titles t on t.id = c.title_id
        left join bridge_profiles p on p.user_id = t.owner_user_id
        where m.buyer_user_id = ${actor.userId} and m.status = 'active'
        order by m.created_at desc limit 100`;
      for (const r of rows) {
        await sql`insert into bridge_story_concept_buyer_views (concept_id, buyer_user_id)
          values (${r.id}, ${actor.userId})`.catch(() => undefined);
      }
      return {
        rightsNote: RIGHTS_NOTE,
        concepts: rows.map((r) => buyerConceptView({
          id: r.id, titleName: r.title_name, logline: r.logline, synopsis: r.synopsis,
          genre: r.genre ?? [], language: r.language, formatTags: r.format_tags,
          creatorName: r.creator_name, creatorNameConsent: r.creator_name_consent,
          interested: r.interested,
        })),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/bridge_story_concept_buyer_|does not exist|undefined_table/i.test(msg)) {
        return { rightsNote: RIGHTS_NOTE, concepts: [] };
      }
      throw err;
    }
  });

export const expressConceptInterest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), note: z.string().max(1000).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "buyer") throw new Error("Forbidden");
    const sql = await getSql();
    try {
      const mapped = await sql<{ title_name: string; owner_user_id: string }>`
        select t.name as title_name, t.owner_user_id
        from bridge_story_concept_buyer_mappings m
        join bridge_story_concept_submissions c on c.id = m.concept_id
        join bridge_titles t on t.id = c.title_id
        where m.concept_id = ${data.id} and m.buyer_user_id = ${actor.userId} and m.status = 'active' limit 1`;
      if (!mapped[0]) throw new Error("Not found");
      await sql`
        insert into bridge_buyer_interest (concept_submission_id, buyer_user_id, interest_level, notes)
        values (${data.id}, ${actor.userId}, ${"INTERESTED"}, ${data.note ?? null})
        on conflict (concept_submission_id, buyer_user_id) do update
          set interest_level = 'INTERESTED', notes = excluded.notes`;
      await writeAudit({ actorUserId: actor.userId, action: "story_concept.buyer_interest", entityType: "bridge_story_concept_submission", entityId: data.id, metadata: {} }).catch(() => undefined);
      const admins = await sql<{ user_id: string }>`select user_id from bridge_profiles where internal_role = 'super_admin'`.catch(() => []);
      for (const a of admins) {
        await notify(sql, `story-interest:${data.id}:${actor.userId}:admin:${a.user_id}`, a.user_id,
          "Buyer interest in a mapped concept",
          `A buyer expressed interest in "${mapped[0].title_name}". Next step: creator agreement (credit + payment terms) before any use.`,
          "/admin/workstations", data.id);
      }
      await notify(sql, `story-interest:${data.id}:${actor.userId}:creator`, mapped[0].owner_user_id,
        "Buyer interest in your concept",
        `A buyer expressed interest in "${mapped[0].title_name}". Bridge will contact you about agreement terms. ${RIGHTS_NOTE}`,
        "/creator", data.id);
      return { ok: true };
    } catch (err) { migrationReady(err); }
  });

/** Creator status incl. mapping/interest counts + name-consent toggle. */
export const getMyConceptMappingStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    try {
      const rows = await sql<{
        id: string; curation_status: string; review_note: string | null;
        info_requested_at: string | Date | null; creator_name_consent: boolean;
        mapped_count: number; interest_count: number;
      }>`
        select c.id, c.curation_status, c.review_note, c.info_requested_at, c.creator_name_consent,
          (select count(*)::int from bridge_story_concept_buyer_mappings m where m.concept_id = c.id and m.status = 'active') as mapped_count,
          (select count(*)::int from bridge_buyer_interest i where i.concept_submission_id = c.id and i.interest_level = 'INTERESTED') as interest_count
        from bridge_story_concept_submissions c
        join bridge_titles t on t.id = c.title_id
        where t.owner_user_id = ${actor.userId}`;
      return {
        statuses: rows.map((r) => ({
          id: r.id,
          label: creatorStatusLabel(r.curation_status, r.mapped_count, r.interest_count, !!r.info_requested_at),
          reviewNote: r.review_note,
          mappedCount: r.mapped_count,
          interestCount: r.interest_count,
          creatorNameConsent: r.creator_name_consent,
        })),
      };
    } catch {
      return { statuses: [] };
    }
  });

export const setCreatorNameConsent = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), consent: z.boolean() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    try {
      const rows = await sql<{ id: string }>`
        update bridge_story_concept_submissions c
        set creator_name_consent = ${data.consent}, updated_at = now()
        from bridge_titles t
        where t.id = c.title_id and c.id = ${data.id} and t.owner_user_id = ${actor.userId}
        returning c.id`;
      if (!rows[0]) throw new Error("Not found");
      return { ok: true };
    } catch (err) { migrationReady(err); }
  });
