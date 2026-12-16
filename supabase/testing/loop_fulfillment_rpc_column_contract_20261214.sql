-- TESTING PROJECT ONLY: align the TVOD fulfillment gate with the existing Loop title columns.
-- loop_titles uses listed/published (not is_listed/is_published) in this Testing schema.
create or replace function public.loop_fulfill_captured_rental(
  p_payment_id text,
  p_order_id text,
  p_user_id uuid,
  p_title_id text,
  p_purchased_at timestamptz,
  p_expires_at timestamptz
) returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  existing public.loop_payment_events%rowtype;
  entitlement public.loop_user_tvod_entitlements%rowtype;
  payload jsonb;
  title_language text;
begin
  if nullif(p_payment_id,'') is null
     or nullif(p_order_id,'') is null
     or p_user_id is null
     or nullif(p_title_id,'') is null
     or p_purchased_at is null
     or p_expires_at is null
     or p_purchased_at > pg_catalog.now() + interval '1 minute'
     or p_expires_at <> p_purchased_at + interval '48 hours' then
    raise exception 'Invalid rental inputs';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('payment:' || p_payment_id, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text || ':' || p_title_id, 0));

  select * into existing
  from public.loop_payment_events
  where event_id = 'tvod:' || p_payment_id
  for update;

  payload := pg_catalog.jsonb_build_object(
    'order_id',p_order_id,
    'title_id',p_title_id,
    'purchased_at',p_purchased_at,
    'expires_at',p_expires_at
  );

  if found then
    if existing.user_id is distinct from p_user_id
       or existing.razorpay_payment_id is distinct from p_payment_id
       or existing.payload->>'order_id' is distinct from p_order_id
       or existing.payload->>'title_id' is distinct from p_title_id then
      raise exception 'Payment identity mismatch';
    end if;
    if existing.status = 'refunded' then
      raise exception 'Refunded payment cannot grant an entitlement';
    end if;
    if existing.status <> 'processed' then
      raise exception 'Payment reconciliation required';
    end if;
    return pg_catalog.jsonb_build_object(
      'deduplicated',true,
      'status',existing.status,
      'expires_at',existing.payload->>'expires_at'
    );
  end if;

  select t.language into title_language
  from public.loop_titles t
  join public.bridge_loop_publications p
    on p.loop_title_id = t.id
   and p.bridge_title_id = t.bridge_title_id
  where t.id = p_title_id
    and t.status in ('APPROVED','PUBLISHED')
    and t.listed = true
    and t.published = true
    and t.access_tier = 'TVOD'
    and p.destination = 'CRAYONS_LOOP'
    and p.authorization_status = 'AUTHORIZED'
    and p.revoked_at is null
    and p.approved_at is not null
    and p.window_start is not null
    and p.window_end is not null
    and p.window_start <= pg_catalog.now()
    and p.window_end > pg_catalog.now()
    and 'WORLDWIDE' = any(p.territories)
    and 'TVOD' = any(p.exploitation_models)
    and exists (
      select 1 from pg_catalog.unnest(p.languages) as allowed(language)
      where pg_catalog.upper(pg_catalog.btrim(allowed.language)) =
            pg_catalog.upper(pg_catalog.btrim(t.language))
    )
  limit 1;

  if not found or title_language is null then
    raise exception 'Publication unavailable';
  end if;

  select * into entitlement
  from public.loop_user_tvod_entitlements
  where user_id = p_user_id
    and title_id = p_title_id
    and access_type = 'RENTAL'
  for update;

  if found and entitlement.purchased_at >= p_purchased_at
     and entitlement.payment_transaction_id <> p_payment_id then
    raise exception 'Newer entitlement requires reconciliation';
  end if;

  if found and entitlement.payment_transaction_id = p_payment_id
     and entitlement.status <> 'ACTIVE' then
    raise exception 'Revoked entitlement requires reconciliation';
  end if;

  insert into public.loop_user_tvod_entitlements(
    user_id,title_id,access_type,purchased_at,expires_at,payment_transaction_id,status
  ) values (
    p_user_id,p_title_id,'RENTAL',p_purchased_at,p_expires_at,p_payment_id,'ACTIVE'
  )
  on conflict(user_id,title_id,access_type) do update
    set purchased_at = excluded.purchased_at,
        expires_at = excluded.expires_at,
        payment_transaction_id = excluded.payment_transaction_id,
        status = excluded.status,
        updated_at = pg_catalog.now();

  insert into public.loop_payment_events(
    event_id,event_name,razorpay_payment_id,user_id,status,payload,processed_at
  ) values (
    'tvod:' || p_payment_id,'tvod_fulfilled',p_payment_id,p_user_id,'processed',payload,pg_catalog.now()
  );

  return pg_catalog.jsonb_build_object(
    'type','TVOD',
    'title_id',p_title_id,
    'access_type','RENTAL',
    'status','ACTIVE',
    'expires_at',p_expires_at
  );
end
$function$;
