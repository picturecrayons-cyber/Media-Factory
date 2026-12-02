-- Grant the approved founder's existing Studio profile the separate Super Admin capability.
-- This migration deliberately does not change account_type, ownership, membership,
-- QC/Legal/Rights, payment, entitlement, or publication state.
-- The exact email + verified Studio profile is required and must resolve to one row.
do $migration$
declare
  v_founder_id text;
  v_existing_admin_id text;
  v_founder_count integer;
  v_existing_admin_count integer;
  v_founder_role text;
begin
  select count(*) into v_founder_count
  from public.bridge_profiles
  where lower(trim(email)) = 'abijithasokan@crayonspictures.com'
    and account_type = 'studio'
    and email_verified = true;

  if v_founder_count <> 1 then
    raise exception 'Founder Super Admin grant stopped: expected exactly one verified founder Studio profile, found %', v_founder_count;
  end if;

  select user_id, internal_role
    into v_founder_id, v_founder_role
  from public.bridge_profiles
  where lower(trim(email)) = 'abijithasokan@crayonspictures.com'
    and account_type = 'studio'
    and email_verified = true
  for update;

  if v_founder_role is not null and v_founder_role <> 'super_admin' then
    raise exception 'Founder Super Admin grant stopped: existing internal role is %, not NULL or super_admin', v_founder_role;
  end if;

  select count(*) into v_existing_admin_count
  from public.bridge_profiles
  where lower(trim(email)) = 'picturecrayons@gmail.com'
    and internal_role = 'super_admin'
    and email_verified = true;

  if v_existing_admin_count <> 1 then
    raise exception 'Founder Super Admin grant stopped: expected exactly one existing verified Super Admin, found %', v_existing_admin_count;
  end if;

  select user_id
    into v_existing_admin_id
  from public.bridge_profiles
  where lower(trim(email)) = 'picturecrayons@gmail.com'
    and internal_role = 'super_admin'
    and email_verified = true
  for update;

  if v_founder_role is null then
    update public.bridge_profiles
       set internal_role = 'super_admin',
           updated_at = now()
     where user_id = v_founder_id
       and lower(trim(email)) = 'abijithasokan@crayonspictures.com'
       and account_type = 'studio'
       and email_verified = true
       and internal_role is null;

    if not found then
      raise exception 'Founder Super Admin grant stopped: guarded update did not affect exactly the expected profile';
    end if;

    -- The migration runner is the actor here. Do not attribute this database
    -- migration to the existing administrator or to the founder's user session.
    insert into public.bridge_audit_logs
      (actor_user_id, action, entity_type, entity_id, metadata)
    values
      (
        'system:migration',
        'user.internal_role.granted',
        'bridge_profile',
        v_founder_id,
        jsonb_build_object(
          'previousRole', null,
          'nextRole', 'super_admin',
          'targetEmail', 'abijithasokan@crayonspictures.com',
          'source', 'approved_founder_super_admin_identity_grant',
          'executionContext', 'database_migration',
          'accountTypePreserved', 'studio',
          'existingSuperAdminPreserved', 'picturecrayons@gmail.com',
          'existingSuperAdminVerified', v_existing_admin_id is not null
        )::text
      );
  end if;

  if not exists (
    select 1 from public.bridge_profiles
    where user_id = v_founder_id
      and lower(trim(email)) = 'abijithasokan@crayonspictures.com'
      and account_type = 'studio'
      and email_verified = true
      and internal_role = 'super_admin'
  ) then
    raise exception 'Founder Super Admin grant verification failed';
  end if;

  if not exists (
    select 1 from public.bridge_profiles
    where user_id = v_existing_admin_id
      and lower(trim(email)) = 'picturecrayons@gmail.com'
      and email_verified = true
      and internal_role = 'super_admin'
  ) then
    raise exception 'Existing Super Admin preservation verification failed';
  end if;
end
$migration$;
