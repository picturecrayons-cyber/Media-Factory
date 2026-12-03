-- Founder Super Admin identity preflight only.
-- This migration deliberately does NOT grant or change any role.
-- A separate authenticated self-claim server action requires a live AAL2
-- bearer token from the exact, verified Studio founder profile.
do $migration$
declare
  v_founder_count integer;
  v_founder_role text;
  v_existing_admin_count integer;
begin
  select count(*)
    into v_founder_count
  from public.bridge_profiles
  where lower(trim(email)) = 'abijithasokan@crayonspictures.com'
    and account_type = 'studio'
    and email_verified = true;

  if v_founder_count <> 1 then
    raise exception 'Founder identity preflight failed: expected exactly one verified Studio profile, found %', v_founder_count;
  end if;

  select internal_role
    into v_founder_role
  from public.bridge_profiles
  where lower(trim(email)) = 'abijithasokan@crayonspictures.com'
    and account_type = 'studio'
    and email_verified = true;

  if v_founder_role is not null and v_founder_role <> 'super_admin' then
    raise exception 'Founder identity preflight failed: conflicting internal role %', v_founder_role;
  end if;

  select count(*)
    into v_existing_admin_count
  from public.bridge_profiles
  where lower(trim(email)) = 'picturecrayons@gmail.com'
    and internal_role = 'super_admin'
    and email_verified = true;

  if v_existing_admin_count <> 1 then
    raise exception 'Founder identity preflight failed: expected exactly one existing verified Super Admin, found %', v_existing_admin_count;
  end if;
end
$migration$;
