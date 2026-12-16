-- Restrict Legal Reviewer title metadata reads to explicitly assigned titles.
-- Other staff roles retain the existing is_staff() visibility behavior.
-- This does not grant access to private evidence tables or permit review decisions.
create or replace function bridge_private.can_read_title(p_title_id text)
returns boolean
language sql
stable
security definer
set search_path = 'pg_catalog', 'public'
as $function$
  select exists (
    select 1
    from public.bridge_titles t
    where t.id = p_title_id
      and (
        bridge_private.can_manage_title(t.id)
        or (
          bridge_private.is_staff()
          and bridge_private.current_internal_role() <> 'legal_reviewer'
        )
        or (
          bridge_private.current_internal_role() = 'legal_reviewer'
          and exists (
            select 1
            from public.bridge_title_legal_reviewer_assignments a
            where a.title_id = t.id
              and a.reviewer_user_id = bridge_private.current_user_id()
              and a.reviewer_role = 'LEGAL'
              and a.status = 'ACTIVE'
              and a.revoked_at is null
          )
        )
        or exists (
          select 1
          from public.bridge_buyer_title_access a
          where a.title_id = t.id
            and a.buyer_user_id = bridge_private.current_user_id()
            and a.revoked_at is null
            and (a.expires_at is null or a.expires_at > now())
            and public.bridge_title_buyer_visibility(t.id)
        )
      )
  );
$function$;
