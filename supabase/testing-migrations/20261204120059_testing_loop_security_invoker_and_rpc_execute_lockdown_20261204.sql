-- TESTING PROJECT ONLY.
-- Do not apply to Crayons Bridge Production without a separately reviewed rollout.
-- Align Loop account views with Production's security_invoker model while preserving
-- row-level ownership checks on the underlying tables.

GRANT SELECT ON TABLE
  public.loop_payment_events,
  public.loop_titles,
  public.loop_user_tvod_entitlements
TO authenticated;

ALTER VIEW public.loop_my_billing
  SET (security_invoker = true);

ALTER VIEW public.loop_my_rentals
  SET (security_invoker = true);

-- The active loop-public-catalog Edge Function calls public_loop_catalog()
-- using its server secret. This legacy promotional RPC is not referenced by
-- that handler; keep service_role execution and remove browser-role execution.
REVOKE EXECUTE ON FUNCTION public.public_loop_promotional_catalog()
  FROM PUBLIC, anon, authenticated;
