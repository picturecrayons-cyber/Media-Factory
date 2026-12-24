/**
 * Pure decision logic for automatic registered-migration application.
 *
 * Founder rule (2026-12-19): database updates must not wait for a human
 * to find an Apply button — the app handles them itself. Auto-apply is
 * therefore ON by default in production, with a kill switch, and never
 * runs on Preview (preview must not mutate the production database).
 */

export interface AutoMigrationEnv {
  VERCEL_ENV?: string;
  BRIDGE_AUTO_MIGRATIONS?: string;
}

/**
 * - `BRIDGE_AUTO_MIGRATIONS=off` (or `false`) is the kill switch.
 * - `BRIDGE_AUTO_MIGRATIONS=on` forces it (e.g. a non-Vercel production
 *   deploy the founder controls).
 * - Otherwise: production Vercel deployments only. Preview, development
 *   and local runs never auto-apply.
 */
export function shouldAutoApplyMigrations(env: AutoMigrationEnv): boolean {
  const flag = env.BRIDGE_AUTO_MIGRATIONS?.trim().toLowerCase();
  if (flag === "off" || flag === "false") return false;
  if (flag === "on" || flag === "true") return true;
  return env.VERCEL_ENV === "production";
}

/**
 * A registered migration is auto-applied unless it is explicitly marked
 * manual-only. Candidate SQL remains discoverable by the admin desk, but
 * must never be applied to Production merely because a deployment starts.
 */
export function isAutoApplyMigration(migration: { autoApply?: boolean }): boolean {
  return migration.autoApply !== false;
}

/** Pending migration ids, in registry order, from assessed statuses. */
export function pendingMigrationIds(
  statuses: readonly { id: string; applied: boolean }[],
): string[] {
  return statuses.filter((s) => !s.applied).map((s) => s.id);
}

/** Retry cooldown after a failed auto-apply pass, so a broken migration
 *  cannot add latency to every request. */
export const AUTO_MIGRATION_RETRY_COOLDOWN_MS = 60_000;

export function autoMigrationRetryDue(
  lastFailedAt: number | null,
  now: number,
): boolean {
  if (lastFailedAt === null) return true;
  return now - lastFailedAt >= AUTO_MIGRATION_RETRY_COOLDOWN_MS;
}
