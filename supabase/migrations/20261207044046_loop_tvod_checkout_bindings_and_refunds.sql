create or replace function public.loop_register_tvod_order(
 p_order_id text,p_user_id uuid,p_title_id uuid,p_amount_paise bigint,p_currency text default 'INR'
) returns jsonb
language plpgsql security definer set search_path=''
as $$
declare t public.loop_titles%rowtype; p public.bridge_loop_publications%rowtype; prior public.loop_tvod_orders%rowtype;
begin
 if nullif(p_order_id,'') is null or p_user_id is null or p_title_id is null or p_amount_paise<=0 or p_currency<>'INR' then
  raise exception 'Invalid TVOD order input';
 end if;
 select * into t from public.loop_titles where id=p_title_id for share;
 if not found then raise exception 'Unknown Loop title'; end if;
 select * into p from public.bridge_loop_publications where loop_title_id=t.id and bridge_title_id=t.bridge_title_id for share;
 if not found or p.authorization_status<>'authorized' or p.approved_at is null or p.revoked_at is not null
  or p.window_start is null or p.window_end is null or p.window_start>now() or p.window_end<=now()
  or not ('WORLDWIDE'=any(p.territories)) or not (t.language=any(p.languages))
  or not ('TVOD'=any(p.exploitation_models)) or t.status<>'approved' or not t.listed or not t.published
  or t.access_tier<>'TVOD' then raise exception 'Bridge publication unavailable'; end if;
 if round(coalesce(t.tvod_rental_price,0)*100)::bigint <> p_amount_paise then raise exception 'TVOD price mismatch'; end if;
 select * into prior from public.loop_tvod_orders where razorpay_order_id=p_order_id;
 if found then
  if prior.user_id<>p_user_id or prior.title_id<>p_title_id or prior.amount_paise<>p_amount_paise or prior.currency<>p_currency then
   raise exception 'Razorpay order already bound to another checkout';
  end if;
  return jsonb_build_object('order_id',prior.razorpay_order_id,'status',prior.status,'duplicate',true);
 end if;
 insert into public.loop_tvod_orders(razorpay_order_id,user_id,title_id,amount_paise,currency)
 values(p_order_id,p_user_id,p_title_id,p_amount_paise,p_currency);
 return jsonb_build_object('order_id',p_order_id,'status','created');
end $$;
revoke all on function public.loop_register_tvod_order(text,uuid,uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.loop_register_tvod_order(text,uuid,uuid,bigint,text) to service_role;

create or replace function public.loop_bind_tvod_capture(
 p_order_id text,p_payment_id text,p_amount_paise bigint,p_currency text
) returns jsonb
language plpgsql security definer set search_path=''
as $$
declare o public.loop_tvod_orders%rowtype;
begin
 if nullif(p_order_id,'') is null or nullif(p_payment_id,'') is null then raise exception 'Payment identifiers missing'; end if;
 select * into o from public.loop_tvod_orders where razorpay_order_id=p_order_id for update;
 if not found then raise exception 'Unmatched Loop order'; end if;
 if o.amount_paise<>p_amount_paise or o.currency<>upper(p_currency) then raise exception 'Loop payment amount/currency mismatch'; end if;
 if o.razorpay_payment_id is not null and o.razorpay_payment_id<>p_payment_id then raise exception 'Loop order already linked to another payment'; end if;
 if o.status='refunded' then raise exception 'Loop order already refunded'; end if;
 update public.loop_tvod_orders set razorpay_payment_id=p_payment_id,status='captured',captured_at=coalesce(captured_at,now()) where id=o.id;
 return jsonb_build_object('user_id',o.user_id,'title_id',o.title_id,'order_id',o.razorpay_order_id,'status','captured');
end $$;
revoke all on function public.loop_bind_tvod_capture(text,text,bigint,text) from public,anon,authenticated;
grant execute on function public.loop_bind_tvod_capture(text,text,bigint,text) to service_role;

create or replace function public.loop_bind_tvod_refund(p_payment_id text,p_refund_id text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare o public.loop_tvod_orders%rowtype;
begin
 select * into o from public.loop_tvod_orders where razorpay_payment_id=p_payment_id for update;
 if not found then
  return pg_catalog.jsonb_build_object('matched',false,'reason','No registered Loop order');
 end if;
 update public.loop_tvod_orders set status='refunded',metadata=metadata||pg_catalog.jsonb_build_object('refund_id',p_refund_id) where id=o.id;
 return pg_catalog.jsonb_build_object('matched',true,'order_id',o.razorpay_order_id,'user_id',o.user_id,'title_id',o.title_id);
end $$;
revoke all on function public.loop_bind_tvod_refund(text,text) from public,anon,authenticated;
grant execute on function public.loop_bind_tvod_refund(text,text) to service_role;
