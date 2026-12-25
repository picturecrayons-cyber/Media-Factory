-- Restrict legal case evidence and reviewer decisions to authorized internal Legal staff.
-- Resolve the role helper across the reconciled Testing and recovered Production schemas.
-- Creator, Studio, Buyer and Investor accounts must not read legal evidence,
-- even when they can read the associated title.

create or replace function private.bridge_claim_review_actor_role()
returns text
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $function$
declare
  v_role text;
begin
  if to_regprocedure('bridge_private.current_internal_role()') is not null then
    execute 'select bridge_private.current_internal_role()' into v_role;
  elsif to_regprocedure('private.bridge_current_internal_role()') is not null then
    execute 'select private.bridge_current_internal_role()' into v_role;
  elsif to_regprocedure('public.bridge_current_internal_role()') is not null then
    execute 'select public.bridge_current_internal_role()' into v_role;
  end if;
  return v_role;
end;
$function$;
revoke all on function private.bridge_claim_review_actor_role() from public, anon;
grant execute on function private.bridge_claim_review_actor_role() to authenticated, service_role;

drop policy if exists bridge_legal_cases_title_read
  on public.bridge_legal_cases;

drop policy if exists bridge_legal_cases_internal_legal_read
  on public.bridge_legal_cases;

create policy bridge_legal_cases_internal_legal_read
  on public.bridge_legal_cases
  for select
  to authenticated
  using (
    private.bridge_claim_review_actor_role() in (
      'legal_reviewer',
      'admin',
      'super_admin'
    )
  );
