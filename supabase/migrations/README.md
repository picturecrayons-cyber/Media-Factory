# Supabase migrations

This directory contains **106 exact SQL statements** recovered from the canonical Crayons Bridge Production migration ledger in Supabase project `mlmgugivsyoxzdgwkbpu` (snapshot: 2026-12-14).

Preview/Testing-only migrations must be explicitly allowlisted in the replay runner and are excluded from this Production ledger inventory and replay. They must be applied and verified only against the isolated Testing project. The complete version, migration-name, byte-count and SHA-256 inventory is maintained at `docs/release/bridge-supabase-migration-reconciliation-2026-11-16.md`. The legacy document filename is retained because the controlled replay runner references it.

Each file uses the exact Production ledger version and migration name. File contents are the exact UTF-8 SQL statement text stored in `supabase_migrations.schema_migrations`, joined with LF; do not format, normalize whitespace, add trailing newlines, or rename migration files without updating and re-verifying the manifest.

Before any migration operation, run the controlled disposable-local replay through the CI job `supabase-migration-replay`. The runner accepts only local Supabase Postgres at `127.0.0.1:55432/postgres`, verifies all 106 source files against the manifest, injects only documented synthetic/pre-ledger fixtures into the disposable local database, and replays the ledger in timestamp order.

**Do not run `supabase db push`, `supabase migration repair`, or any Production migration operation as part of source reconciliation.** A successful local replay is not Production deployment authorization.
