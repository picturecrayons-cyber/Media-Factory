-- Restrict verified-owner associations to read-only service access.
-- The private SECURITY DEFINER review transaction is the only write path.
revoke all on table public.bridge_verified_title_owners
  from public, anon, authenticated, service_role;
grant select on table public.bridge_verified_title_owners to service_role;
