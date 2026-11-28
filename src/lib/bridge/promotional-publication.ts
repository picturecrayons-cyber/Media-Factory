import { randomUUID } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { findCoveringRightsGrant, type BridgeRightsGrant } from "./rights-coverage";

const publicationInput = z.object({ bridgeTitleId: z.string().min(8).max(128) });

const POSTER_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

export const getLoopPromotionalPublication = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(publicationInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.read_catalog");
    const sql = await getSql();
    const rows = await sql<{
      authorization_status: string;
      approved_at: string | Date | null;
      revoked_at: string | Date | null;
      window_start: string | Date | null;
      window_end: string | Date | null;
      metadata: Record<string, unknown> | null;
    }>`
      select authorization_status, approved_at, revoked_at, window_start, window_end, metadata
      from bridge_loop_publications
      where bridge_title_id = ${data.bridgeTitleId}
        and destination = 'CRAYONS_LOOP'
        and metadata->>'publicationKind' = 'PROMOTIONAL'
      order by updated_at desc
      limit 1
    `;
    const row = rows[0];
    return row ? {
      status: row.authorization_status,
      approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
      revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
      windowStart: row.window_start ? new Date(row.window_start).toISOString() : null,
      windowEnd: row.window_end ? new Date(row.window_end).toISOString() : null,
    } : null;
  });

export const authorizeLoopPromotionalPublication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(publicationInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.publish");

    return (await getSql()).transaction(async (sql) => {
      await sql`select id from bridge_titles where id = ${data.bridgeTitleId} for update`;
      const titles = await sql<{
        id: string; slug: string; name: string; synopsis: string; language: string;
        year: number | null; runtime_minutes: number | null; poster_key: string | null;
        archived_at: string | Date | null; genres: string[] | null;
      }>`
        select id, slug, name, synopsis, language, year, runtime_minutes, poster_key,
          archived_at, genres
        from bridge_titles where id = ${data.bridgeTitleId} limit 1
      `;
      const title = titles[0];
      if (!title || title.archived_at) throw new Error("Title is missing or archived");
      if (!title.poster_key) throw new Error("A poster asset is required for Coming Soon publication");
      if (!title.language?.trim()) throw new Error("A title language is required for rights verification");

      const posters = await sql<{
        id: string; verified_object_key: string | null; byte_size: number | null;
        content_type: string | null; checksum_sha256: string | null;
        storage_verified_at: string | Date | null; storage_business_state: string;
        restore_state: string;
      }>`
        select id, verified_object_key, byte_size, content_type, checksum_sha256,
          storage_verified_at, storage_business_state, restore_state
        from bridge_assets
        where title_id = ${title.id}
          and s3_key = ${title.poster_key}
          and kind in ('poster', 'poster_vertical')
        order by created_at desc
        limit 1
      `;
      const poster = posters[0];
      if (!poster || !poster.verified_object_key || !poster.storage_verified_at ||
          !poster.checksum_sha256 || Number(poster.byte_size ?? 0) <= 0 ||
          !POSTER_TYPES.includes(String(poster.content_type || "").toLowerCase()) ||
          poster.storage_business_state !== "ACTIVE" || poster.restore_state !== "READY") {
        throw new Error("Poster must have a verified, sealed, active OCI object and checksum before publication");
      }

      const qc = await sql<{ approved: boolean }>`
        select exists (
          select 1 from bridge_qc_cases q
          where q.title_id = ${title.id}
            and q.status = 'PASSED'
            and q.reviewer_findings->0->>'posterKey' = ${title.poster_key}
        ) as approved
      `;
      if (!qc[0]?.approved) throw new Error("Recorded QC approval for the current poster is required");

      const grants = await sql<BridgeRightsGrant & { promotional_rights: boolean }>`
        select id, status, territories, languages, media, window_start, window_end,
          exclusivity, promotional_rights
        from bridge_rights_grants
        where title_id = ${title.id}
          and status = 'VALID'
          and promotional_rights is true
        order by created_at desc
      `;
      const now = new Date();
      const rightsGrant = grants.find((grant) => {
        if (!grant.promotional_rights || !grant.window_end) return false;
        return Boolean(findCoveringRightsGrant([grant], {
          destination: "CRAYONS_LOOP",
          territories: ["WORLDWIDE"],
          languages: [title.language],
          exploitationModels: ["PROMOTIONAL"],
          windowStart: now.toISOString(),
          windowEnd: new Date(grant.window_end).toISOString(),
          now,
        }));
      });
      if (!rightsGrant || !rightsGrant.window_end) {
        throw new Error("No current VALID rights grant explicitly covers WORLDWIDE CRAYONS_LOOP PROMOTIONAL use");
      }

      const legal = await sql<{ approved: boolean }>`
        select exists (
          select 1 from bridge_legal_cases l
          where l.title_id = ${title.id}
            and l.status = 'APPROVED'
            and l.evidence->0->>'grantId' = ${rightsGrant.id}
        ) as approved
      `;
      if (!legal[0]?.approved) throw new Error("Legal approval linked to this exact promotional rights grant is required");

      const windowEnd = new Date(rightsGrant.window_end);
      if (!Number.isFinite(windowEnd.getTime()) || windowEnd <= now) {
        throw new Error("Promotional rights window is not currently active");
      }

      const existing = await sql<{ id: string; metadata: Record<string, unknown> | null }>`
        select id, metadata from bridge_loop_publications
        where bridge_title_id = ${title.id} and destination = 'CRAYONS_LOOP'
        order by updated_at desc limit 1
        for update
      `;
      if (existing[0] && existing[0].metadata?.publicationKind !== "PROMOTIONAL") {
        throw new Error("A non-promotional Loop publication already exists for this title; use its dedicated release workflow");
      }

      const loopRows = await sql<{ id: string }>`
        select id from loop_titles where bridge_title_id = ${title.id} limit 1
      `;
      const loopTitleId = loopRows[0]?.id ?? randomUUID();
      const posterUrl = `https://bridge.crayonspictures.in/api/loop/poster?titleId=${encodeURIComponent(title.id)}`;
      const metadata = {
        source: "CRAYONS_BRIDGE",
        publicationKind: "PROMOTIONAL",
        presentation: "POSTER_ONLY",
        posterAssetId: poster.id,
        rightsGrantId: rightsGrant.id,
        authorizedBy: actor.userId,
        playbackEnabled: false,
      };

      await sql`
        insert into loop_titles (
          id, bridge_title_id, slug, title, synopsis, language, genres,
          runtime_minutes, release_year, access_tier, price_paise,
          poster_url, trailer_url, status, is_listed, is_published, updated_at
        ) values (
          ${loopTitleId}, ${title.id}, ${title.slug}, ${title.name}, ${title.synopsis},
          ${title.language}, ${title.genres ?? []}, ${title.runtime_minutes}, ${title.year},
          'FREE', 0, ${posterUrl}, null, 'COMING_SOON', true, true, now()
        )
        on conflict (bridge_title_id) do update set
          slug = excluded.slug,
          title = excluded.title,
          synopsis = excluded.synopsis,
          language = excluded.language,
          genres = excluded.genres,
          runtime_minutes = excluded.runtime_minutes,
          release_year = excluded.release_year,
          access_tier = 'FREE',
          price_paise = 0,
          poster_url = excluded.poster_url,
          trailer_url = null,
          status = 'COMING_SOON',
          is_listed = true,
          is_published = true,
          updated_at = now()
      `;

      const publicationId = existing[0]?.id ?? randomUUID();
      await sql`
        insert into bridge_loop_publications (
          id, bridge_title_id, loop_title_id, destination, authorization_status,
          territories, languages, exploitation_models, window_start, window_end,
          approved_by, approved_at, revoked_at, metadata, updated_at
        ) values (
          ${publicationId}, ${title.id}, ${loopTitleId}, 'CRAYONS_LOOP', 'authorized',
          ARRAY['WORLDWIDE']::text[], ARRAY[${title.language}]::text[],
          ARRAY['PROMOTIONAL']::text[], ${now.toISOString()}, ${windowEnd.toISOString()},
          ${actor.userId}, now(), null, ${JSON.stringify(metadata)}::jsonb, now()
        )
        on conflict (id) do update set
          loop_title_id = excluded.loop_title_id,
          authorization_status = 'authorized',
          territories = excluded.territories,
          languages = excluded.languages,
          exploitation_models = excluded.exploitation_models,
          window_start = excluded.window_start,
          window_end = excluded.window_end,
          approved_by = excluded.approved_by,
          approved_at = now(),
          revoked_at = null,
          metadata = excluded.metadata,
          updated_at = now()
      `;

      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution.promotional_publish_loop",
        entityType: "bridge_title",
        entityId: title.id,
        metadata: { loopTitleId, rightsGrantId: rightsGrant.id, posterAssetId: poster.id },
      }, sql);

      return { ok: true as const, loopTitleId, status: "AUTHORIZED" as const, posterUrl };
    });
  });

export const revokeLoopPromotionalPublication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(publicationInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.revoke");
    return (await getSql()).transaction(async (sql) => {
      const rows = await sql<{ id: string; loop_title_id: string | null; metadata: Record<string, unknown> | null }>`
        select id, loop_title_id, metadata from bridge_loop_publications
        where bridge_title_id = ${data.bridgeTitleId}
          and destination = 'CRAYONS_LOOP'
          and metadata->>'publicationKind' = 'PROMOTIONAL'
        order by updated_at desc limit 1 for update
      `;
      const publication = rows[0];
      if (!publication) throw new Error("Promotional publication not found");
      await sql`
        update bridge_loop_publications
        set authorization_status = 'revoked', revoked_at = now(), updated_at = now()
        where id = ${publication.id}
      `;
      if (publication.loop_title_id) {
        await sql`
          update loop_titles
          set status = 'REVOKED', is_listed = false, is_published = false, updated_at = now()
          where id = ${publication.loop_title_id}
        `;
      }
      await writeAudit({
        actorUserId: actor.userId,
        action: "distribution.promotional_revoke_loop",
        entityType: "bridge_title",
        entityId: data.bridgeTitleId,
      }, sql);
      return { ok: true as const, status: "REVOKED" as const };
    });
  });
