-- Server-only session existence check for protected Loop API routes.
-- Reject revoked Supabase sessions while an access JWT remains valid.
create or replace function public.bridge_loop_is_auth_session_active(
  p_auth_user_id uuid,
  p_session_id uuid
)
returns boolean
language sql
security definer
set search_path = pg_catalog, auth
as $$
  select exists (
    select 1
    from auth.sessions s
    where s.id = p_session_id
      and s.user_id = p_auth_user_id
      and (s.not_after is null or s.not_after > now())
  );
$$;

revoke all on function public.bridge_loop_is_auth_session_active(uuid, uuid) from public;
revoke all on function public.bridge_loop_is_auth_session_active(uuid, uuid) from anon;
revoke all on function public.bridge_loop_is_auth_session_active(uuid, uuid) from authenticated;
grant execute on function public.bridge_loop_is_auth_session_active(uuid, uuid) to service_role;