-- Personal Loop billing and rental views must use the caller's RLS context.
-- The underlying tables already have authenticated owner/entitlement SELECT policies.
-- This grants only SELECT and keeps anonymous access denied.

grant select on table
  public.loop_payment_events,
  public.loop_user_tvod_entitlements,
  public.loop_titles
to authenticated;

alter view public.loop_my_billing
  set (security_invoker = true, security_barrier = true);

alter view public.loop_my_rentals
  set (security_invoker = true, security_barrier = true);

revoke all on table public.loop_my_billing from public, anon;
revoke all on table public.loop_my_rentals from public, anon;
grant select on table public.loop_my_billing to authenticated;
grant select on table public.loop_my_rentals to authenticated;

comment on view public.loop_my_billing is
  'Personal billing view; SECURITY INVOKER; base-table RLS enforces user ownership.';
comment on view public.loop_my_rentals is
  'Personal rental view; SECURITY INVOKER; base-table RLS enforces user entitlements.';
