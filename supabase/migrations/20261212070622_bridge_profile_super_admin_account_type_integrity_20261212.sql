-- Candidate migration: preserve one Global Super Admin on the Studio account only.
-- Independent Creator profiles must never carry internal Super Admin privileges.
-- This migration removes invalid assignments; it does not grant any role.
-- Production promotion requires separate, explicit approval.

begin;

update public.bridge_profiles
set internal_role = null,
    updated_at = now()
where internal_role = 'super_admin'
  and account_type <> 'studio';

do $$
declare
  v_definition text;
begin
  select pg_get_constraintdef(oid)
    into v_definition
  from pg_constraint
  where conrelid = 'public.bridge_profiles'::regclass
    and conname = 'bridge_profiles_super_admin_account_type_chk';

  if v_definition is null then
    alter table public.bridge_profiles
      add constraint bridge_profiles_super_admin_account_type_chk
      check (
        internal_role is distinct from 'super_admin'
        or account_type = 'studio'
      );
  elsif regexp_replace(v_definition, '\\s+', '', 'g')
    <> 'CHECK(((internal_roleISDISTINCTFROM''super_admin''::text)OR(account_type=''studio''::text)))' then
    raise exception 'Existing Super Admin/account-type constraint differs from expected Studio-only definition';
  end if;
end
$$;

-- A Global Super Admin is unique across the entire Bridge profile table.
-- If more than one Studio profile still has this role, index creation fails closed.
create unique index if not exists bridge_profiles_single_global_super_admin_uidx
  on public.bridge_profiles (internal_role)
  where internal_role = 'super_admin';

commit;
