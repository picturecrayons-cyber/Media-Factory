-- Explicitly deny direct PostgREST client access to every RLS-enabled table
-- that has no policy. Server-side service-role workflows continue to use the
-- audited application authorization layer; no anon/authenticated grants are added.
do $$
declare
  target record;
begin
  for target in
    select n.nspname as schema_name, c.relname as table_name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r','p')
      and n.nspname in ('public','private')
      and c.relrowsecurity
      and not exists (
        select 1 from pg_policies p
        where p.schemaname = n.nspname and p.tablename = c.relname
      )
  loop
    execute format(
      'create policy %I on %I.%I as restrictive for all to anon, authenticated using (false) with check (false)',
      'deny_direct_client_api_access',
      target.schema_name,
      target.table_name
    );
  end loop;
end
$$;

-- Trigger-only guard uses no relation/function names and needs no ambient path.
do $$
begin
  if to_regprocedure('public.bridge_dit_prevent_hdd_evidence_delete()') is not null then
    alter function public.bridge_dit_prevent_hdd_evidence_delete() set search_path = '';
  end if;
end
$$;
