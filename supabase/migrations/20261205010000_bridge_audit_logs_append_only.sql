-- Make Bridge audit history append-only for every application execution path.
-- UPDATE/DELETE are blocked by a trigger even for the database owner role used
-- by the server connection. service_role also loses UPDATE/DELETE/TRUNCATE grants.
-- Emergency superuser maintenance remains an explicit out-of-band operation.
begin;

create or replace function public.bridge_reject_audit_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  raise exception 'bridge_audit_logs is append-only; % is forbidden', tg_op
    using errcode = '55000';
end;
$function$;

revoke all on function public.bridge_reject_audit_mutation() from public;
revoke all on function public.bridge_reject_audit_mutation() from anon, authenticated, service_role;

drop trigger if exists bridge_audit_logs_append_only on public.bridge_audit_logs;
create trigger bridge_audit_logs_append_only
before update or delete on public.bridge_audit_logs
for each row execute function public.bridge_reject_audit_mutation();

revoke update, delete, truncate on table public.bridge_audit_logs from public;
revoke update, delete, truncate on table public.bridge_audit_logs from anon, authenticated, service_role;
grant select, insert on table public.bridge_audit_logs to service_role;

commit;
