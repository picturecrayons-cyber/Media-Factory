-- Testing currently has two personal Loop views created outside the recovered
-- Production migration ledger. Harden them where present, but do not create
-- either view on Production, where neither currently exists.

do $loop_personal_view_hardening$
begin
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
