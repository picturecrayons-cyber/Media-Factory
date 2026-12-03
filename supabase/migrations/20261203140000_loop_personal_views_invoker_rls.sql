-- Testing currently has two personal Loop views created outside the recovered
-- Production migration ledger. Harden them where present, but do not create
-- either view on Production, where neither currently exists.

do $loop_personal_view_hardening$
begin
  -- Invoker views need owner-scoped access to title metadata. A title is
  -- readable only when the caller owns a fulfilled rental/payment record.
  drop policy if exists loop_titles_rental_owner_read on public.loop_titles;
  create policy loop_titles_rental_owner_read
    on public.loop_titles for select to authenticated
    using (
      exists (
        select 1 from public.loop_user_tvod_entitlements e
        where e.title_id = loop_titles.id
          and e.user_id = (select auth.uid())
          and e.status = 'ACTIVE'
      )
      or exists (
        select 1 from public.loop_payment_events p
        where p.payload ->> 'title_id' = loop_titles.id::text
          and p.user_id = (select auth.uid())
          and p.event_name = 'tvod_fulfilled'
          and p.status in ('processed', 'refunded')
      )
    );

  if to_regclass('public.loop_my_billing') is not null then
    grant select on table public.loop_payment_events, public.loop_titles to authenticated;
    alter view public.loop_my_billing
      set (security_invoker = true, security_barrier = true);
    revoke all on table public.loop_my_billing from public, anon;
    grant select on table public.loop_my_billing to authenticated;
  end if;

  if to_regclass('public.loop_my_rentals') is not null then
    grant select on table public.loop_user_tvod_entitlements, public.loop_titles to authenticated;
    alter view public.loop_my_rentals
      set (security_invoker = true, security_barrier = true);
    revoke all on table public.loop_my_rentals from public, anon;
    grant select on table public.loop_my_rentals to authenticated;
  end if;
end;
$loop_personal_view_hardening$;
