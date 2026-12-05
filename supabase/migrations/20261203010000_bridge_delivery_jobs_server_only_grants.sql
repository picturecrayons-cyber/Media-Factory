-- Keep delivery jobs server-only. The application accesses this table through
-- authenticated server functions using the server-side database connection;
-- browser roles must not have direct table privileges.
--
-- Production inventory (2026-12-03): zero rows; RLS enabled; one
-- authenticated internal-only policy. This migration removes broad client ACLs
-- without changing rows, policies, or the server-side service_role path.

revoke all privileges on table public.bridge_delivery_jobs from public;
revoke all privileges on table public.bridge_delivery_jobs from anon;
revoke all privileges on table public.bridge_delivery_jobs from authenticated;

grant select, insert, update, delete on table public.bridge_delivery_jobs to service_role;
