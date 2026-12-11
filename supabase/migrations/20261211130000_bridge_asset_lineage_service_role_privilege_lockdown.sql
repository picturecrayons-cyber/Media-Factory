-- Supabase's public-schema default ACL grants broad table privileges to service_role.
-- Reassert the narrow privilege contract for immutable asset lineage explicitly.
revoke all privileges on table public.bridge_asset_lineage from public, anon, authenticated, service_role;
grant select, insert on table public.bridge_asset_lineage to service_role;
