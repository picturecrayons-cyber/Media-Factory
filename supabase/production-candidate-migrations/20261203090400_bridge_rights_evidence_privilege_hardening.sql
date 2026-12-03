-- Remove service-role UPDATE/DELETE/TRUNCATE bypasses from immutable
-- Bridge rights-evidence review history.
begin;

alter table public.bridge_rights_evidence force row level security;

revoke all on table public.bridge_rights_evidence
  from public, anon, authenticated, service_role;

grant select, insert on table public.bridge_rights_evidence to service_role;

commit;
