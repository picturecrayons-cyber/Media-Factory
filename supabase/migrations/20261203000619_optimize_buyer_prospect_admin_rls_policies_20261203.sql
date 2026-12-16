alter policy bridge_buyer_prospects_admin_insert
on public.bridge_buyer_prospects
to authenticated
with check (
  exists (
    select 1
    from public.bridge_profiles p
    where p.user_id = ((select auth.uid()))::text
      and p.internal_role = any (array['super_admin'::text, 'admin'::text])
  )
);

alter policy bridge_buyer_prospects_admin_select
on public.bridge_buyer_prospects
to authenticated
using (
  exists (
    select 1
    from public.bridge_profiles p
    where p.user_id = ((select auth.uid()))::text
      and p.internal_role = any (array['super_admin'::text, 'admin'::text])
  )
);

alter policy bridge_buyer_prospects_admin_update
on public.bridge_buyer_prospects
to authenticated
using (
  exists (
    select 1
    from public.bridge_profiles p
    where p.user_id = ((select auth.uid()))::text
      and p.internal_role = any (array['super_admin'::text, 'admin'::text])
  )
)
with check (
  exists (
    select 1
    from public.bridge_profiles p
    where p.user_id = ((select auth.uid()))::text
      and p.internal_role = any (array['super_admin'::text, 'admin'::text])
  )
);