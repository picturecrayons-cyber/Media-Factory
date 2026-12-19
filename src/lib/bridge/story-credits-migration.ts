import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { dbSource, getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import {
  STORY_CREDITS_MIGRATION_ID,
  STORY_CREDITS_MIGRATION_STATEMENTS,
  assessStoryCreditsMigration,
  canApplyStoryCreditsMigration,
  type StoryCreditsMigrationStatus,
} from "./story-credits-migration-core";


/**
 * One-purpose production migration applier for the Story/Concept credits
 * schema (supabase/migrations/20261219110000_bridge_story_concept_paid_creator_credits.sql).
 *
 * Why this exists: the migration does not auto-apply (CI only replays it
 * locally, the Vercel build does not run scripts/migrate.mjs, and running
 * that migrator wholesale would replay every root migrations/*.sql file
 * against production). The Bridge server runtime already holds the
 * production database connection, so a verified Super Admin can apply
 * exactly this one idempotent migration from the admin dashboard — no
 * manual SQL Editor step, no extra service, no cost.
 *
 * Safety contract:
 * - Super Admin only, verified email, checked server-side on every call.
 * - No arbitrary SQL: the statements below are hardcoded and identical in
 *   effect to the migration file. The client sends only a literal
 *   confirmation and the fixed migration id.
 * - Explicit confirmation required; nothing runs on page load or deploy.
 * - Refused on Vercel Preview (staging binding) and on the PGLite fallback.
 * - Transactional, advisory-locked, idempotent: once verification passes,
 *   further calls are a no-op that only report status.
 * - Audit-logged in bridge_audit_logs inside the same transaction.
 */

export {
  STORY_CREDITS_MIGRATION_ID,
  STORY_CREDITS_MIGRATION_STATEMENTS,
  assessStoryCreditsMigration,
  canApplyStoryCreditsMigration,
  type StoryCreditsMigrationStatus,
};

const VERIFY_SQL = `
  select
    to_regclass('public.bridge_story_concept_credits') is not null as table_exists,
    (select count(*) from information_schema.columns
      where table_schema = 'public'
        and table_name = 'bridge_story_concept_submissions'
        and column_name in ('credit_id', 'payment_id', 'submission_source')) as link_columns,
    coalesce(
      (select relrowsecurity from pg_class
        where oid = to_regclass('public.bridge_story_concept_credits')),
      false
    ) as rls_enabled,
    (select count(*) from pg_policies
      where schemaname = 'public'
        and tablename = 'bridge_story_concept_credits'
        and policyname = 'deny_anon_authenticated_bridge_story_concept_credits') as deny_policies,
    (select count(*) from pg_indexes
      where schemaname = 'public'
        and tablename = 'bridge_story_concept_credits'
        and indexname in (
          'bridge_story_concept_credits_user_status_idx',
          'bridge_story_concept_credits_consumed_concept_idx'
        )) as indexes
`;

type VerifyRow = Parameters<typeof assessStoryCreditsMigration>[0];

async function readStatus(sql: Sql): Promise<StoryCreditsMigrationStatus> {
  const rows = await sql.query<VerifyRow>(VERIFY_SQL);
  return assessStoryCreditsMigration(rows[0]);
}

async function requireSuperAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canApplyStoryCreditsMigration(actor)) {
    throw new Error("Super Admin access required");
  }
  return actor;
}

export const getStoryCreditsMigrationStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireSuperAdmin(context.userId);
    const sql = await getSql();
    return readStatus(sql);
  });

const applySchema = z.object({
  migrationId: z.literal(STORY_CREDITS_MIGRATION_ID),
  confirm: z.literal(true),
});

export const applyStoryCreditsMigration = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(applySchema)
  .handler(async ({ context }) => {
    const actor = await requireSuperAdmin(context.userId);
    if (process.env.VERCEL_ENV === "preview") {
      throw new Error(
        "Refused on Preview: this migration is applied from production only.",
      );
    }
    if (dbSource !== "postgres") {
      throw new Error(
        "Refused: no production Postgres binding in this environment.",
      );
    }
    const sql = await getSql();
    const before = await readStatus(sql);
    if (before.applied) {
      return { ...before, alreadyApplied: true };
    }
    const after = await sql.transaction(async (tx) => {
      // Serialize concurrent clicks; released automatically at commit.
      await tx.query("select pg_advisory_xact_lock(hashtext($1))", [
        STORY_CREDITS_MIGRATION_ID,
      ]);
      const recheck = await readStatus(tx);
      if (recheck.applied) return recheck;
      for (const statement of STORY_CREDITS_MIGRATION_STATEMENTS) {
        await tx.query(statement);
      }
      const verified = await readStatus(tx);
      if (!verified.applied) {
        throw new Error(
          "Migration verification failed; transaction rolled back.",
        );
      }
      await tx.query(
        "create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())",
      );
      await tx.query(
        "insert into _migrations (name) values ($1) on conflict (name) do nothing",
        [`${STORY_CREDITS_MIGRATION_ID}.sql`],
      );
      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "migration.story_credits_applied",
          entityType: "database_migration",
          entityId: STORY_CREDITS_MIGRATION_ID,
          metadata: { via: "super_admin_dashboard", verified },
        },
        tx,
      );
      return verified;
    });
    return { ...after, alreadyApplied: false };
  });
