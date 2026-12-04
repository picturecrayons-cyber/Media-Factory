-- Non-mutating founder identity preflight.
-- This migration intentionally DOES NOT grant, revoke, or modify any internal role.
-- Founder Super Admin access remains pending a separate, explicit and audited
-- authorization action after TOTP/AAL2 and independent security sign-off.
--
-- The migration only verifies that the expected identities are unambiguous,
-- verified and have the expected account types. It does not alter profile rows,
-- audit logs, film rights, QC/Legal state, payments, entitlements or publication.

do $migration$
declare
  v_founder_count integer;
  v_existing_admin_count integer;
  v_founder_role text;
  v_existing_admin_role text;
begin
  select count(*) into v_founder_count
    from public.bridge_profiles
   where lower(trim(email)) = 'abijithasokan@crayonspictures.com'
     and account_type = 'studio'
     and email_verified = true;

  if v_founder_count <> 1 then
    raise exception 'Founder identity preflight stopped: expected exactly one verified Studio profile, found %', v_founder_count;
  end if;

  select internal_role into v_founder_role
    from public.bridge_profiles
   where lower(trim(email)) = 'abijithasokan@crayonspictures.com'
     and account_type = 'studio'
     and email_verified = true;

  if v_founder_role is not null and v_founder_role <> 'super_admin' then
    raise exception 'Founder identity preflight stopped: unexpected existing internal role %', v_founder_role;
  end if;

  select count(*) into v_existing_admin_count
    from public.bridge_profiles
   where lower(trim(email)) = 'picturecrayons@gmail.com'
     and email_verified = true
     and internal_role = 'super_admin';

  if v_existing_admin_count <> 1 then
    raise exception 'Founder identity preflight stopped: expected exactly one existing verified Super Admin, found %', v_existing_admin_count;
  end if;

  select internal_role into v_existing_admin_role
    from public.bridge_profiles
   where lower(trim(email)) = 'picturecrayons@gmail.com'
     and email_verified = true
     and internal_role = 'super_admin';

  if v_existing_admin_role <> 'super_admin' then
    raise exception 'Existing Super Admin preservation check failed';
  end if;

  raise notice 'Founder identity preflight passed. No internal role or audit record was changed.';
end
$migration$;
