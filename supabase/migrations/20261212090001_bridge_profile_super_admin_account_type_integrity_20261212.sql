-- Candidate migration: enforce the Bridge internal Super Admin/account-type invariant.
-- Safe to replay locally and apply to Testing. Production promotion requires its own approval.
-- Invalid stored grants are removed; no role is granted by this migration.

begin;

update public.bridge_profiles
set internal_role = null,
    updated_at = now()
where internal_role = 'super_admin'
  and account_type <> 'independent_creator';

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
        or account_type = 'independent_creator'
      );
  elsif regexp_replace(v_definition, '\s+', '', 'g')
    <> 'CHECK(((internal_roleISDISTINCTFROM''super_admin''::text)OR(account_type=''independent_creator''::text)))' then
    raise exception 'Existing Super Admin/account-type constraint differs from expected definition';
  end if;
end
$$;

commit;
