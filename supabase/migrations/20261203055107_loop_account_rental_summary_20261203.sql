create or replace view public.loop_my_rentals with (security_barrier = true) as
select e.id,t.title,e.access_type,e.purchased_at,e.expires_at,e.status
from public.loop_user_tvod_entitlements e
join public.loop_titles t on t.id=e.title_id
where auth.uid() is not null and e.user_id=auth.uid();

create or replace view public.loop_my_billing with (security_barrier = true) as
select p.id,coalesce(t.title,'Film rental') as title,
case when p.status='refunded' then 'refunded' else 'paid' end as status,
nullif(p.payload->>'purchased_at','')::timestamptz as purchased_at,p.received_at
from public.loop_payment_events p
left join public.loop_titles t on t.id::text=p.payload->>'title_id'
where auth.uid() is not null and p.user_id=auth.uid()
and p.event_name='tvod_fulfilled' and p.status in ('processed','refunded');

revoke all on public.loop_my_rentals from public,anon;
revoke all on public.loop_my_billing from public,anon;
grant select on public.loop_my_rentals to authenticated;
grant select on public.loop_my_billing to authenticated;