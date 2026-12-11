create or replace function private.bridge_has_title_operational_access(p_title_id text)
returns boolean
language sql
stable
security definer
set search_path to ''
set row_security = off
as $function$
  select exists (
    select 1
    from public.bridge_title_operational_assignments a
    join public.bridge_profiles p on p.user_id = a.assignee_user_id
    where a.title_id = p_title_id
      and a.status = 'ACTIVE'
      and p.email_verified = true
      and p.internal_role is null
      and p.account_type in ('independent_creator', 'studio')
      and (
        a.assignee_user_id = (select auth.uid())::text
        or exists (
          select 1
          from public.bridge_loop_identity_links l
          where l.bridge_user_id = a.assignee_user_id
            and l.auth_user_id = (select auth.uid())
        )
      )
  );
$function$;

revoke all on function private.bridge_has_title_operational_access(text) from public, anon;
grant execute on function private.bridge_has_title_operational_access(text) to authenticated, service_role;

drop policy if exists bridge_titles_operational_assignment_select on public.bridge_titles;
create policy bridge_titles_operational_assignment_select
  on public.bridge_titles
  for select
  to authenticated
  using (private.bridge_has_title_operational_access(id));

-- The earlier Testing-only helper was created before migration replay exposed
-- that bridge_private is not part of the canonical migration ledger. Remove
-- that policy/function only where they exist; preserve the ordinary read rule.
drop policy if exists bridge_titles_authorized_select on public.bridge_titles;
do $$
begin
  if to_regprocedure('bridge_private.can_read_title(text)') is not null then
    execute $policy$
      create policy bridge_titles_authorized_select
        on public.bridge_titles
        for select
        to authenticated
        using (
          bridge_private.can_read_title(id)
          or private.bridge_has_verified_title_claim(id)
        )
    $policy$;
  end if;

  if to_regprocedure('bridge_private.has_title_operational_access(text)') is not null then
    execute 'drop function bridge_private.has_title_operational_access(text)';
  end if;
end
$$;
