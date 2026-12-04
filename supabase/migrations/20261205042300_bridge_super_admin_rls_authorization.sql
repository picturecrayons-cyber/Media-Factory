-- Keep the database RLS helper aligned with Bridge's explicit internal-role model.
-- Admin retains the existing access; verified Super Admin is also an administrator.
-- This changes no table grants, policies, profile rows, or Production database state.
create or replace function bridge_private.is_admin()
returns boolean
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
  select coalesce(
    bridge_private.current_internal_role() in ('admin', 'super_admin'),
    false
  );
$function$;
