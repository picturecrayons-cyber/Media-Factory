-- The Supabase migration ledger is internal control metadata.
-- RLS is enabled with no client policies; remove the unnecessary client grants
-- as defense in depth. Migration execution remains owned by postgres/service tooling.
begin;

revoke all privileges on table public._migrations from public, anon, authenticated;

commit;
