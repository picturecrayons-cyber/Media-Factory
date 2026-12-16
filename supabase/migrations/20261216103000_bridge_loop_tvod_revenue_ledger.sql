-- Record Loop TVOD capture/refund evidence in the Bridge financial ledger.
-- Called only by the Loop server using service_role after provider verification
-- and the existing Loop TVOD order/capture/refund binding RPCs succeed.
create or replace function public.bridge_record_loop_tvod_revenue(
  p_kind text,
  p_event_id text,
  p_payment_id text,
  p_refund_id text,
  p_amount_paise bigint,
  p_currency text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  order_row public.loop_tvod_orders%rowtype;
  loop_title_row public.loop_titles%rowtype;
  existing_row public.bridge_financial_ledger%rowtype;
  ledger_key text;
  prior_refunds bigint;
begin
  if p_kind is null or p_kind not in ('capture', 'refund') or
     nullif(trim(p_event_id), '') is null or
     nullif(trim(p_payment_id), '') is null or
     p_amount_paise is null or p_amount_paise <= 0 or
     upper(coalesce(p_currency, '')) <> 'INR' then
    raise exception 'Invalid Loop TVOD ledger input';
  end if;

  if p_kind = 'capture' then
    ledger_key := 'loop-tvod:capture:' || p_payment_id;
  else
    if nullif(trim(p_refund_id), '') is null then
      raise exception 'Loop TVOD refund identity missing';
    end if;
    ledger_key := 'loop-tvod:refund:' || p_refund_id;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(ledger_key, 0)
  );

  select * into existing_row
  from public.bridge_financial_ledger
  where idempotency_key = ledger_key
  for update;

  if found then
    if existing_row.amount_paise <> p_amount_paise or
       existing_row.currency <> 'INR' or
       existing_row.metadata->>'razorpay_payment_id' is distinct from p_payment_id or
       existing_row.metadata->>'ledger_kind' is distinct from p_kind or
       (p_kind = 'refund' and existing_row.metadata->>'razorpay_refund_id' is distinct from p_refund_id) then
      raise exception 'Loop TVOD ledger idempotency identity mismatch';
    end if;
    return pg_catalog.jsonb_build_object(
      'recorded', true,
      'deduplicated', true,
      'ledger_id', existing_row.id,
      'idempotency_key', ledger_key
    );
  end if;

  select * into order_row
  from public.loop_tvod_orders
  where razorpay_payment_id = p_payment_id
  for update;

  if not found then
    raise exception 'Loop TVOD order not found for captured payment';
  end if;

  if p_kind = 'capture' then
    if order_row.status <> 'captured' or
       order_row.amount_paise <> p_amount_paise or
       order_row.currency <> 'INR' then
      raise exception 'Loop TVOD capture does not match the bound order';
    end if;
  else
    if order_row.status <> 'refunded' or order_row.currency <> 'INR' then
      raise exception 'Loop TVOD refund does not match a refunded order';
    end if;

    select coalesce(sum(amount_paise), 0)::bigint into prior_refunds
    from public.bridge_financial_ledger
    where entry_type = 'REFUND'
      and metadata->>'ledger_source' = 'loop_tvod'
      and metadata->>'razorpay_payment_id' = p_payment_id;

    if prior_refunds + p_amount_paise > order_row.amount_paise then
      raise exception 'Loop TVOD refunds exceed captured order amount';
    end if;
  end if;

  select * into loop_title_row
  from public.loop_titles
  where id = order_row.title_id;

  if not found or nullif(loop_title_row.bridge_title_id, '') is null then
    raise exception 'Loop TVOD title has no Bridge title mapping';
  end if;

  insert into public.bridge_financial_ledger (
    title_id,
    entry_type,
    classification,
    amount_paise,
    currency,
    reference,
    metadata,
    idempotency_key,
    source_event_id
  ) values (
    loop_title_row.bridge_title_id,
    case when p_kind = 'capture' then 'REVENUE' else 'REFUND' end,
    'BILLABLE',
    p_amount_paise,
    'INR',
    case when p_kind = 'capture'
      then 'LOOP_TVOD_CAPTURE:' || p_payment_id
      else 'LOOP_TVOD_REFUND:' || p_refund_id
    end,
    pg_catalog.jsonb_build_object(
      'ledger_source', 'loop_tvod',
      'ledger_kind', p_kind,
      'loop_order_id', order_row.id,
      'loop_razorpay_order_id', order_row.razorpay_order_id,
      'loop_title_id', order_row.title_id,
      'bridge_title_id', loop_title_row.bridge_title_id,
      'buyer_user_id', order_row.user_id,
      'razorpay_payment_id', p_payment_id,
      'razorpay_refund_id', p_refund_id,
      'source_event_id', p_event_id
    ),
    ledger_key,
    p_event_id
  )
  returning * into existing_row;

  return pg_catalog.jsonb_build_object(
    'recorded', true,
    'deduplicated', false,
    'ledger_id', existing_row.id,
    'idempotency_key', ledger_key
  );
end;
$$;

revoke all on function public.bridge_record_loop_tvod_revenue(text, text, text, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.bridge_record_loop_tvod_revenue(text, text, text, text, bigint, text)
  to service_role;

comment on function public.bridge_record_loop_tvod_revenue(text, text, text, text, bigint, text) is
  'Idempotently records Loop TVOD captures and processed refunds in the Bridge financial ledger after Loop server-side order binding. Service-role only; does not grant or revoke playback entitlement.';
