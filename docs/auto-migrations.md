# Database migrations — automatic

Founder rule (2026-12-19): nobody should have to hunt for an Apply button
after a deploy. The app handles database updates itself.

## How it works

1. A feature PR that needs schema registers its migration in
   `src/lib/bridge/migration-registry-core.ts` (hardcoded idempotent
   statements + verification spec), in the same PR as its
   `supabase/migrations/<id>.sql` file.
2. After the production deploy, the first database use in each process
   (`getSql()` in `src/lib/db.ts`) runs one auto-apply pass
   (`src/lib/bridge/migration-auto.ts`):
   - one schema-snapshot query; already-applied migrations no-op;
   - each pending migration applies in its own transaction under a
     per-migration advisory lock (concurrent instances cannot
     double-apply), with verification read-back inside the transaction;
   - `_migrations` ledger + `bridge_audit_logs` row
     (`actor_user_id = system:auto-migration`,
     `via: automatic_on_deploy_first_request`) in the same transaction.
3. `/admin` → Database Updates is status + manual retry fallback only.

## Safety

- Production only (`VERCEL_ENV=production`). Preview/development never
  auto-apply, so a preview can never mutate the production database.
- Kill switch: `BRIDGE_AUTO_MIGRATIONS=off`. Force on (non-Vercel
  production): `BRIDGE_AUTO_MIGRATIONS=on`.
- Only registered, idempotent statements run — no arbitrary SQL.
- A failed pass is logged, does not take the site down, and retries
  after a 60-second cooldown on a later request.
- Migrations that replace a constraint on an existing table must declare
  it in `verify.constraints`; table/columns existing is not proof the
  migration ran (licence-schedule sign error, 2026-12-19).

## What "Applied ✓" proves (post-deploy verification, 2026-12-20)

Applied means every object in the migration's verify spec was read back
from the production database: tables, key columns of each created table,
every added column, indexes, deny policies bound to their table, RLS
enabled on guarded tables, and replaced constraints by definition.
`migration-registry.test.ts` fails if a statement creates an object the
verify spec does not check, so a future migration cannot silently read
as applied while part of it is missing.

Applied does **not** prove the feature workflow end to end (payment
capture, owner signing, playback, email delivery). Those stay verified
per feature in production; the Database Updates panel shows the schema
check counts (tables/columns/indexes/policies/RLS) per migration so a
partial state is visible instead of a bare label.
