import { pbkdf2Sync, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import type { LoopProfile, LoopWatchProgress, LoopSubscription } from "./types";

const PIN_PATTERN = /^\d{4,6}$/;
const PIN_ITERATIONS = 210_000;
const PIN_KEY_LENGTH = 32;

function derivePinHash(pin: string, salt: string): string {
  return pbkdf2Sync(pin, salt, PIN_ITERATIONS, PIN_KEY_LENGTH, "sha256").toString("hex");
}

function verifyPin(pin: string, salt: string, storedHash: string): boolean {
  const actual = Buffer.from(derivePinHash(pin, salt), "hex");
  const expected = Buffer.from(storedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Per-account PIN setup and verification are backed by the server-only
 * loop_parental_controls table. No PIN material is returned to the browser.
 */
export const getConsumerProfiles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ profiles: LoopProfile[]; activeProfile: LoopProfile }> => {
    const sql = await getSql();
    let rows = await sql<{
      id: string;
      user_id: string;
      name: string;
      kind: string;
      is_active: boolean;
      avatar: string | null;
      created_at: string | Date;
    }>`
      select id, user_id, name, kind, is_active, avatar, created_at
      from loop_profiles
      where user_id = ${context.userId}
      order by kind asc, created_at asc
    `;

    if (rows.length === 0) {
      const primaryId = randomUUID();
      const kidsId = randomUUID();
      const defaultName = context.userEmail?.split("@")[0] || "Viewer";
      await sql`
        insert into loop_profiles (id, user_id, name, kind, is_active, avatar)
        values
          (${primaryId}, ${context.userId}, ${defaultName}, 'adult', true, '👤'),
          (${kidsId}, ${context.userId}, 'Crayons Kids', 'kids', false, '🎨')
        on conflict (id) do nothing
      `;
      rows = await sql<{
        id: string;
        user_id: string;
        name: string;
        kind: string;
        is_active: boolean;
        avatar: string | null;
        created_at: string | Date;
      }>`
        select id, user_id, name, kind, is_active, avatar, created_at
        from loop_profiles
        where user_id = ${context.userId}
        order by kind asc, created_at asc
      `;
    }

    const controls = await sql<{ pin_hash: string }>`
      select pin_hash from loop_parental_controls
      where user_id = ${context.userId}::uuid
      limit 1
    `;
    const pinConfigured = Boolean(controls[0]?.pin_hash);
    const profiles: LoopProfile[] = rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      name: r.name,
      kind: (r.kind as "adult" | "kids") || "adult",
      isActive: Boolean(r.is_active),
      avatar: r.avatar || (r.kind === "kids" ? "🎨" : "👤"),
      createdAt: new Date(r.created_at).toISOString(),
    }));
    const activeProfile = profiles.find((p) => p.isActive) || profiles[0];
    return { profiles, activeProfile, pinConfigured } as {
      profiles: LoopProfile[];
      activeProfile: LoopProfile;
    };
  });

/** Set or change the account's parental PIN. */
export const setParentalPin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    pin: z.string().regex(PIN_PATTERN),
    currentPin: z.string().regex(PIN_PATTERN).optional(),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const existing = await sql<{
      pin_hash: string;
      pin_salt: string;
      failed_attempts: number;
      locked_until: string | Date | null;
    }>`
      select pin_hash, pin_salt, failed_attempts, locked_until
      from loop_parental_controls
      where user_id = ${context.userId}::uuid
      for update
    `;
    if (existing[0]) {
      const lockedUntil = existing[0].locked_until
        ? new Date(existing[0].locked_until).getTime()
        : 0;
      if (lockedUntil > Date.now()) {
        throw new Error("Parental PIN is temporarily locked. Try again later.");
      }
      if (!data.currentPin || !verifyPin(data.currentPin, existing[0].pin_salt, existing[0].pin_hash)) {
        throw new Error("Current parental PIN is incorrect.");
      }
    }
    const salt = randomBytes(32).toString("hex");
    const hash = derivePinHash(data.pin, salt);
    await sql`
      insert into loop_parental_controls (user_id, pin_hash, pin_salt, failed_attempts, locked_until)
      values (${context.userId}::uuid, ${hash}, ${salt}, 0, null)
      on conflict (user_id) do update
      set pin_hash = excluded.pin_hash, pin_salt = excluded.pin_salt,
          failed_attempts = 0, locked_until = null, updated_at = now()
    `;
    return { ok: true };
  });

/** Verify the parental PIN with bounded failed attempts and server-side lockout. */
export const verifyParentalPin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ pin: z.string().regex(PIN_PATTERN) }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const rows = await sql<{
      pin_hash: string;
      pin_salt: string;
      failed_attempts: number;
      locked_until: string | Date | null;
    }>`
      select pin_hash, pin_salt, failed_attempts, locked_until
      from loop_parental_controls
      where user_id = ${context.userId}::uuid
      limit 1
    `;
    const control = rows[0];
    if (!control) return { ok: false, reason: "PIN_NOT_CONFIGURED" as const };
    const lockedUntil = control.locked_until ? new Date(control.locked_until).getTime() : 0;
    if (lockedUntil > Date.now()) return { ok: false, reason: "LOCKED" as const };
    const valid = verifyPin(data.pin, control.pin_salt, control.pin_hash);
    if (valid) {
      await sql`
        update loop_parental_controls
        set failed_attempts = 0, locked_until = null, updated_at = now()
        where user_id = ${context.userId}::uuid
      `;
      return { ok: true as const };
    }
    await sql`
      update loop_parental_controls
      set failed_attempts = least(failed_attempts + 1, 5),
          locked_until = case when failed_attempts + 1 >= 5
            then now() + interval '15 minutes' else locked_until end,
          updated_at = now()
      where user_id = ${context.userId}::uuid
    `;
    return { ok: false as const, reason: "INVALID_PIN" as const };
  });

/**
 * Switch active consumer profile. Kids profiles require a valid parental PIN.
 * All updates are owner-scoped and the target row must exist.
 */
export const setActiveConsumerProfile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    profileId: z.string().min(1).max(128),
    parentalPin: z.string().regex(PIN_PATTERN).optional(),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const target = await sql<{ id: string; kind: string }>`
      select id, kind from loop_profiles
      where user_id = ${context.userId} and id = ${data.profileId}
      limit 1
    `;
    if (!target[0]) return { ok: false as const, reason: "PROFILE_NOT_FOUND" as const };
    if (target[0].kind === "kids") {
      if (!data.parentalPin) return { ok: false as const, reason: "PARENTAL_PIN_REQUIRED" as const };
      const controls = await sql<{ pin_hash: string; pin_salt: string; failed_attempts: number; locked_until: string | Date | null }>`
        select pin_hash, pin_salt, failed_attempts, locked_until
        from loop_parental_controls where user_id = ${context.userId}::uuid limit 1
      `;
      const control = controls[0];
      if (!control) return { ok: false as const, reason: "PARENTAL_PIN_NOT_CONFIGURED" as const };
      if (control.locked_until && new Date(control.locked_until).getTime() > Date.now()) {
        return { ok: false as const, reason: "PARENTAL_PIN_LOCKED" as const };
      }
      if (!verifyPin(data.parentalPin, control.pin_salt, control.pin_hash)) {
        await sql`
          update loop_parental_controls
          set failed_attempts = least(failed_attempts + 1, 5),
              locked_until = case when failed_attempts + 1 >= 5
                then now() + interval '15 minutes' else locked_until end,
              updated_at = now()
          where user_id = ${context.userId}::uuid
        `;
        return { ok: false as const, reason: "INVALID_PARENTAL_PIN" as const };
      }
    }
    await sql`
      update loop_profiles set is_active = false where user_id = ${context.userId}
    `;
    await sql`
      update loop_profiles set is_active = true
      where user_id = ${context.userId} and id = ${data.profileId}
    `;
    return { ok: true as const };
  });

/** Create a profile without storing or returning a PIN. */
export const createConsumerProfile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    name: z.string().min(1).max(40),
    kind: z.enum(["adult", "kids"]),
    avatar: z.string().optional(),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const existing = await sql<{ id: string; kind: string }>`
      select id, kind from loop_profiles where user_id = ${context.userId} and kind = 'adult' limit 1
    `;
    if (!existing[0]) throw new Error("An adult profile is required to create an additional profile.");
    if (data.kind === "kids") {
      const controls = await sql<{ pin_hash: string }>`
        select pin_hash from loop_parental_controls where user_id = ${context.userId}::uuid limit 1
      `;
      if (!controls[0]?.pin_hash) throw new Error("Set a parental PIN before creating a Kids profile.");
    }
    const id = randomUUID();
    const avatar = data.avatar || (data.kind === "kids" ? "🎈" : "🎬");
    await sql`
      insert into loop_profiles (id, user_id, name, kind, is_active, avatar)
      values (${id}, ${context.userId}, ${data.name}, ${data.kind}, false, ${avatar})
    `;
    return { ok: true, id };
  });

/**
 * Save playback position / watch progress for resume functionality
 */
export const saveWatchProgress = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    loopTitleId: z.string().min(1),
    positionSeconds: z.number().int().min(0),
    durationSeconds: z.number().int().min(0),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const completed = data.durationSeconds > 0 && data.positionSeconds / data.durationSeconds > 0.9;

    await sql`
      insert into loop_watch_progress (
        user_id, loop_title_id, position_seconds, duration_seconds, completed, updated_at
      ) values (
        ${context.userId}, ${data.loopTitleId}, ${data.positionSeconds}, ${data.durationSeconds}, ${completed}, now()
      )
      on conflict (user_id, loop_title_id) do update set
        position_seconds = excluded.position_seconds,
        duration_seconds = excluded.duration_seconds,
        completed = excluded.completed,
        updated_at = now()
    `;

    return { ok: true };
  });

/**
 * Get watch progress for continuing watching
 */
export const getWatchProgress = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ loopTitleId: z.string().min(1) }))
  .handler(async ({ context, data }): Promise<LoopWatchProgress | null> => {
    const sql = await getSql();
    const rows = await sql<{
      loop_title_id: string;
      position_seconds: number;
      duration_seconds: number;
      completed: boolean;
      updated_at: string | Date;
    }>`
      select loop_title_id, position_seconds, duration_seconds, completed, updated_at
      from loop_watch_progress
      where user_id = ${context.userId} and loop_title_id = ${data.loopTitleId}
      limit 1
    `;

    if (!rows[0]) return null;

    return {
      loopTitleId: rows[0].loop_title_id,
      positionSeconds: rows[0].position_seconds,
      durationSeconds: rows[0].duration_seconds,
      completed: Boolean(rows[0].completed),
      updatedAt: new Date(rows[0].updated_at).toISOString(),
    };
  });

/**
 * Toggle title in consumer Watchlist
 */
export const toggleWatchlist = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ loopTitleId: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const existing = await sql<{ loop_title_id: string }>`
      select loop_title_id from loop_watchlist
      where user_id = ${context.userId} and loop_title_id = ${data.loopTitleId}
      limit 1
    `;

    if (existing.length > 0) {
      await sql`
        delete from loop_watchlist
        where user_id = ${context.userId} and loop_title_id = ${data.loopTitleId}
      `;
      return { inWatchlist: false };
    } else {
      await sql`
        insert into loop_watchlist (user_id, loop_title_id)
        values (${context.userId}, ${data.loopTitleId})
        on conflict (user_id, loop_title_id) do nothing
      `;
      return { inWatchlist: true };
    }
  });

/**
 * Check if a title is in consumer watchlist
 */
export const isTitleInWatchlist = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ loopTitleId: z.string().min(1) }))
  .handler(async ({ context, data }): Promise<boolean> => {
    const sql = await getSql();
    const existing = await sql<{ loop_title_id: string }>`
      select loop_title_id from loop_watchlist
      where user_id = ${context.userId} and loop_title_id = ${data.loopTitleId}
      limit 1
    `;
    return existing.length > 0;
  });

/**
 * List consumer watchlist titles
 */
export const getConsumerWatchlist = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      bridge_title_id: string | null;
      slug: string;
      title: string;
      synopsis: string;
      poster_path: string | null;
      backdrop_path: string | null;
      maturity_rating: string;
      duration_minutes: number | null;
      access_tier: string;
    }>`
      select
        l.id, l.bridge_title_id, l.slug, l.title, l.synopsis, l.poster_path,
        l.backdrop_path, l.maturity_rating, l.duration_minutes, l.access_tier
      from loop_watchlist w
      join loop_titles l on l.id = w.loop_title_id
      where w.user_id = ${context.userId}
      order by w.created_at desc
    `;

    return {
      items: rows.map((r) => ({
        id: r.id,
        bridgeTitleId: r.bridge_title_id,
        slug: r.slug,
        title: r.title,
        synopsis: r.synopsis,
        posterPath: r.poster_path,
        backdropPath: r.backdrop_path,
        maturityRating: r.maturity_rating,
        durationMinutes: r.duration_minutes,
        accessTier: r.access_tier,
      })),
    };
  });
