import { randomUUID } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import type { LoopProfile, LoopWatchProgress } from "./types";

type ViewerProfileRow = {
  id: string;
  user_id: string;
  display_name: string;
  is_kids: boolean;
  is_primary: boolean;
  created_at: string | Date;
};

async function listViewerProfiles(sql: Sql, userId: string) {
  return sql<ViewerProfileRow>`
    select id, user_id, display_name, is_kids, is_primary, created_at
    from loop_viewer_profiles
    where user_id = ${userId}
    order by is_primary desc, created_at asc, id asc
  `;
}

async function requirePrimaryViewerProfileId(sql: Sql, userId: string): Promise<string> {
  const rows = await sql<{ id: string }>`
    select id from loop_viewer_profiles
    where user_id = ${userId} and is_primary = true
    limit 1
  `;
  if (!rows[0]) {
    throw new Error("Loop viewer profile is not initialized. Load the profile list and retry.");
  }
  return rows[0].id;
}

/**
 * Get or provision one default consumer profile using the current Loop schema.
 * Kids profiles are created only when the account owner explicitly requests one.
 */
export const getConsumerProfiles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ profiles: LoopProfile[]; activeProfile: LoopProfile }> => {
    const sql = await getSql();
    let rows = await listViewerProfiles(sql, context.userId);

    if (rows.length === 0) {
      const defaultName = (context.userEmail?.split("@")[0] || "Viewer").slice(0, 24);
      await sql`
        insert into loop_viewer_profiles (id, user_id, display_name, is_kids, is_primary)
        values (${randomUUID()}, ${context.userId}, ${defaultName}, false, true)
        on conflict do nothing
      `;
      rows = await listViewerProfiles(sql, context.userId);
    }

    if (rows.length === 0) {
      throw new Error("Loop viewer profile could not be initialized.");
    }

    const profiles: LoopProfile[] = rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      name: row.display_name,
      kind: row.is_kids ? "kids" : "adult",
      isActive: Boolean(row.is_primary),
      avatar: row.is_kids ? "🎨" : "👤",
      createdAt: new Date(row.created_at).toISOString(),
    }));

    const activeProfile = profiles.find((profile) => profile.isActive) || profiles[0];
    return { profiles, activeProfile };
  });

/** Switch the active profile without allowing cross-account profile selection. */
export const setActiveConsumerProfile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ profileId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const target = await tx<{ id: string }>`
        select id from loop_viewer_profiles
        where id = ${data.profileId} and user_id = ${context.userId}
        limit 1 for update
      `;
      if (!target[0]) throw new Error("Viewer profile not found for this account.");

      await tx`
        update loop_viewer_profiles
        set is_primary = false, updated_at = now()
        where user_id = ${context.userId} and is_primary = true
      `;
      await tx`
        update loop_viewer_profiles
        set is_primary = true, updated_at = now()
        where id = ${data.profileId} and user_id = ${context.userId}
      `;
    });
    return { ok: true };
  });

/** Create an adult or kids profile in the schema-supported fields. */
export const createConsumerProfile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    name: z.string().trim().min(1).max(24),
    kind: z.enum(["adult", "kids"]),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const id = randomUUID();
    await sql`
      insert into loop_viewer_profiles (id, user_id, display_name, is_kids, is_primary)
      values (${id}, ${context.userId}, ${data.name}, ${data.kind === "kids"}, false)
    `;
    return { ok: true, id };
  });

/** Save playback progress against the current viewer profile. */
export const saveWatchProgress = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    loopTitleId: z.string().min(1),
    positionSeconds: z.number().int().min(0),
    durationSeconds: z.number().int().min(0),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const profileId = await requirePrimaryViewerProfileId(sql, context.userId);
    const completed = data.durationSeconds > 0 && data.positionSeconds / data.durationSeconds > 0.9;

    await sql`
      insert into loop_watch_progress (
        user_id, title_id, profile_id, position_seconds, duration_seconds, completed, updated_at
      ) values (
        ${context.userId}, ${data.loopTitleId}, ${profileId},
        ${data.positionSeconds}, ${data.durationSeconds}, ${completed}, now()
      )
      on conflict (profile_id, title_id) do update set
        position_seconds = excluded.position_seconds,
        duration_seconds = excluded.duration_seconds,
        completed = excluded.completed,
        updated_at = now()
    `;
    return { ok: true };
  });

/** Get progress for the authenticated user's active viewer profile. */
export const getWatchProgress = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ loopTitleId: z.string().min(1) }))
  .handler(async ({ context, data }): Promise<LoopWatchProgress | null> => {
    const sql = await getSql();
    const profileId = await requirePrimaryViewerProfileId(sql, context.userId);
    const rows = await sql<{
      title_id: string;
      position_seconds: number;
      duration_seconds: number;
      completed: boolean;
      updated_at: string | Date;
    }>`
      select title_id, position_seconds, duration_seconds, completed, updated_at
      from loop_watch_progress
      where user_id = ${context.userId}
        and profile_id = ${profileId}
        and title_id = ${data.loopTitleId}
      limit 1
    `;

    if (!rows[0]) return null;
    return {
      loopTitleId: rows[0].title_id,
      positionSeconds: rows[0].position_seconds,
      durationSeconds: rows[0].duration_seconds,
      completed: Boolean(rows[0].completed),
      updatedAt: new Date(rows[0].updated_at).toISOString(),
    };
  });

/** Toggle a title in the active viewer profile's watchlist. */
export const toggleWatchlist = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ loopTitleId: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const profileId = await requirePrimaryViewerProfileId(sql, context.userId);
    const existing = await sql<{ id: string }>`
      select id from loop_watchlists
      where user_id = ${context.userId}
        and profile_id = ${profileId}
        and title_id = ${data.loopTitleId}
      limit 1
    `;

    if (existing[0]) {
      await sql`
        delete from loop_watchlists
        where user_id = ${context.userId}
          and profile_id = ${profileId}
          and title_id = ${data.loopTitleId}
      `;
      return { inWatchlist: false };
    }

    await sql`
      insert into loop_watchlists (user_id, profile_id, title_id)
      values (${context.userId}, ${profileId}, ${data.loopTitleId})
      on conflict (profile_id, title_id) do nothing
    `;
    return { inWatchlist: true };
  });

/** Check membership in the active viewer profile's watchlist. */
export const isTitleInWatchlist = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ loopTitleId: z.string().min(1) }))
  .handler(async ({ context, data }): Promise<boolean> => {
    const sql = await getSql();
    const profileId = await requirePrimaryViewerProfileId(sql, context.userId);
    const existing = await sql<{ id: string }>`
      select id from loop_watchlists
      where user_id = ${context.userId}
        and profile_id = ${profileId}
        and title_id = ${data.loopTitleId}
      limit 1
    `;
    return existing.length > 0;
  });

/** List only currently authorized Loop titles in the active profile's watchlist. */
export const getConsumerWatchlist = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    const profileId = await requirePrimaryViewerProfileId(sql, context.userId);
    const rows = await sql<{
      id: string;
      bridge_title_id: string | null;
      slug: string;
      title: string;
      synopsis: string;
      poster_url: string | null;
      backdrop_url: string | null;
      age_rating: string | null;
      runtime_minutes: number | null;
      access_tier: string;
    }>`
      select
        l.id, l.bridge_title_id, l.slug, l.title, l.synopsis, l.poster_url,
        l.backdrop_url, l.age_rating, l.runtime_minutes, l.access_tier
      from loop_watchlists w
      join loop_titles l on l.id = w.title_id
      join bridge_loop_publications p on p.loop_title_id = l.id
      where w.user_id = ${context.userId}
        and w.profile_id = ${profileId}
        and p.authorization_status = 'AUTHORIZED'
        and p.window_start is not null and p.window_start <= now()
        and p.window_end is not null and p.window_end > now()
        and l.status = 'PUBLISHED' and l.is_listed = true and l.is_published = true
      order by w.created_at desc
    `;

    return {
      items: rows.map((row) => ({
        id: row.id,
        bridgeTitleId: row.bridge_title_id,
        slug: row.slug,
        title: row.title,
        synopsis: row.synopsis,
        posterPath: row.poster_url,
        backdropPath: row.backdrop_url,
        maturityRating: row.age_rating || "U",
        durationMinutes: row.runtime_minutes,
        accessTier: row.access_tier,
      })),
    };
  });
