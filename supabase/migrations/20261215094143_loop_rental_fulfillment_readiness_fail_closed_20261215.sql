-- Replace the permissive placeholder with a fail-closed check of the durable
-- rental fulfillment contract. This does not create orders or grant entitlements.
create or replace function public.loop_rental_fulfillment_ready()
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select
    pg_catalog.to_regclass('public.loop_payment_events') is not null
    and pg_catalog.to_regclass('public.loop_user_tvod_entitlements') is not null
    and pg_catalog.to_regclass('public.loop_titles') is not null
    and pg_catalog.to_regclass('public.bridge_loop_publications') is not null
    and exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = pg_catalog.to_regclass('public.loop_payment_events')
        and a.attname = 'event_id' and a.attnum > 0 and not a.attisdropped
    )
    and exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = pg_catalog.to_regclass('public.loop_payment_events')
        and a.attname = 'razorpay_payment_id' and a.attnum > 0 and not a.attisdropped
    )
    and exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = pg_catalog.to_regclass('public.loop_payment_events')
        and a.attname = 'status' and a.attnum > 0 and not a.attisdropped
    )
    and exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = pg_catalog.to_regclass('public.loop_user_tvod_entitlements')
        and a.attname = 'payment_transaction_id' and a.attnum > 0 and not a.attisdropped
    )
    and exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = pg_catalog.to_regclass('public.loop_user_tvod_entitlements')
        and a.attname = 'expires_at' and a.attnum > 0 and not a.attisdropped
    )
    and exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = pg_catalog.to_regclass('public.loop_titles')
        and a.attname = 'bridge_title_id' and a.attnum > 0 and not a.attisdropped
    )
    and exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = pg_catalog.to_regclass('public.bridge_loop_publications')
        and a.attname = 'authorization_status' and a.attnum > 0 and not a.attisdropped
    )
    and pg_catalog.has_table_privilege('service_role', 'public.loop_payment_events', 'SELECT,INSERT,UPDATE')
    and pg_catalog.has_table_privilege('service_role', 'public.loop_user_tvod_entitlements', 'SELECT,INSERT,UPDATE')
    and pg_catalog.has_table_privilege('service_role', 'public.loop_titles', 'SELECT')
    and pg_catalog.has_table_privilege('service_role', 'public.bridge_loop_publications', 'SELECT')
    and coalesce(pg_catalog.has_function_privilege(
      'service_role',
      pg_catalog.to_regprocedure('public.loop_fulfill_captured_rental(text,text,uuid,uuid,timestamp with time zone,timestamp with time zone)'),
      'EXECUTE'
    ), false)
    and coalesce(pg_catalog.has_function_privilege(
      'service_role',
      pg_catalog.to_regprocedure('public.loop_refund_captured_rental(text,text)'),
      'EXECUTE'
    ), false);
$function$;

revoke all on function public.loop_rental_fulfillment_ready() from public, anon, authenticated;
grant execute on function public.loop_rental_fulfillment_ready() to service_role;