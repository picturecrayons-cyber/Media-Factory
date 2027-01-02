-- Crayons Bridge: remove browser-role access to internal migration metadata.
-- This is a migration proposal only. Do not apply to Production without a separate
-- Founder approval and a tested rollback / migration-runner verification.
--
-- The current audit confirmed public._migrations has RLS enabled but grants
-- anon and authenticated SELECT/INSERT/UPDATE/DELETE/TRUNCATE and other table
-- privileges. RLS does not constrain TRUNCATE.
--
-- Keep owner and service_role grants unchanged; remove only browser-role grants.
REVOKE ALL PRIVILEGES ON TABLE public._migrations FROM anon, authenticated;

COMMENT ON TABLE public._migrations IS
  'Internal migration metadata. Browser roles anon and authenticated must not access this table.';
