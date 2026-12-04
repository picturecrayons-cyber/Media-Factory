-- Harden immutable DIT evidence trigger functions against mutable search_path.
-- These trigger bodies only read OLD/NEW row fields and raise exceptions; they
-- do not require schema lookup. An empty search_path is therefore safe.
-- Source-only migration: apply to the Testing project after migration-history
-- reconciliation. Never apply to Production without separate release approval.

alter function public.bridge_dit_reject_manifest_mutation()
  set search_path = '';

alter function public.bridge_dit_reject_session_manifest_mutation()
  set search_path = '';

do $$
declare
  manifest_config text[];
  session_config text[];
begin
  select p.proconfig into manifest_config
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'bridge_dit_reject_manifest_mutation'
    and pg_get_function_identity_arguments(p.oid) = '';

  select p.proconfig into session_config
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'bridge_dit_reject_session_manifest_mutation'
    and pg_get_function_identity_arguments(p.oid) = '';

  if not ('search_path=""' = any(coalesce(manifest_config, array[]::text[]))) then
    raise exception 'DIT manifest trigger search_path hardening verification failed';
  end if;

  if not ('search_path=""' = any(coalesce(session_config, array[]::text[]))) then
    raise exception 'DIT session-manifest trigger search_path hardening verification failed';
  end if;
end
$$;
