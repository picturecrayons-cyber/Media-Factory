import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  applyRegisteredMigration,
  getMigrationDeskStatus,
  type MigrationStatus,
} from "@/lib/bridge/migration-desk";

/**
 * Super Admin "Database updates" panel: status only in normal operation.
 * Registered migrations apply AUTOMATICALLY after a production deploy
 * (first database use); the Apply button below is only a retry fallback
 * if an automatic pass ever fails. No SQL Editor step, ever.
 */
export function MigrationDeskPanel() {
  const queryClient = useQueryClient();
  const statusQ = useQuery({
    queryKey: ["migration-desk"],
    queryFn: () => getMigrationDeskStatus(),
    retry: 1,
  });
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function apply(migration: MigrationStatus) {
    setBusyId(migration.id);
    setMessage(null);
    try {
      const result = await applyRegisteredMigration({
        data: { migrationId: migration.id, confirm: true },
      });
      setMessage(
        result.alreadyApplied
          ? `${migration.label}: already applied and verified. No change made.`
          : `${migration.label}: applied and verified. ${migration.feature} is now unblocked.`,
      );
      setConfirmingId(null);
      await queryClient.invalidateQueries({ queryKey: ["migration-desk"] });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Migration failed.");
    } finally {
      setBusyId(null);
    }
  }

  const migrations = statusQ.data?.migrations ?? [];
  const pending = migrations.filter((m) => !m.applied).length;

  return (
    <section aria-label="Database updates" className="space-y-3 rounded-xl border border-border p-4">
      <div>
        <h3 className="text-sm font-semibold">Database updates</h3>
        <p className="text-sm text-muted">
          {statusQ.isPending
            ? "Checking database update status…"
            : statusQ.isError
              ? "Database update status unavailable."
              : pending === 0
                ? "All database updates applied — schema objects verified in the database (tables, columns, indexes, deny policies, RLS). That proves the schema, not each feature workflow. New updates apply automatically after deploy — nothing for you to click."
                : `${pending} database update${pending === 1 ? "" : "s"} pending. They apply automatically; use Apply only to retry now.`}
        </p>
      </div>
      {migrations.map((migration) => (
        <div
          key={migration.id}
          className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium">
              {migration.label}{" "}
              <span className={`text-xs font-semibold uppercase tracking-wider ${migration.applied ? "text-brand-blue" : "text-muted"}`}>
                {migration.applied ? "Applied ✓" : "Pending"}
              </span>
            </p>
            <p className="text-sm text-muted">{migration.feature}</p>
            <p className="text-xs text-muted">{migration.id}</p>
            <p className="text-xs text-muted">
              Schema checks: tables {migration.checks.tables}/{migration.expected.tables} ·
              columns {migration.checks.columns}/{migration.expected.columns} · indexes{" "}
              {migration.checks.indexes}/{migration.expected.indexes} · deny policies{" "}
              {migration.checks.policies}/{migration.expected.policies} · RLS{" "}
              {migration.checks.rls}/{migration.expected.rls}
              {migration.expected.constraints > 0
                ? ` · constraints ${migration.checks.constraints}/${migration.expected.constraints}`
                : ""}
            </p>
          </div>
          {!migration.applied ? (
            confirmingId === migration.id ? (
              <div className="flex gap-2">
                <Button disabled={busyId === migration.id} onClick={() => apply(migration)}>
                  {busyId === migration.id ? "Applying…" : "Confirm apply"}
                </Button>
                <Button
                  variant="outline"
                  disabled={busyId === migration.id}
                  onClick={() => setConfirmingId(null)}
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button onClick={() => setConfirmingId(migration.id)}>Apply</Button>
            )
          ) : null}
        </div>
      ))}
      {confirmingId ? (
        <p className="text-sm text-muted">
          This runs only the fixed, idempotent statements for that one update in a
          single transaction, verifies the result, and writes an audit record.
          It cannot run other SQL.
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}
    </section>
  );
}
